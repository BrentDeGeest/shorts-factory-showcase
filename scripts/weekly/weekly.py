"""Weekly Shorts tools, used by the /weekly-shorts skill (.claude/skills/weekly-shorts/SKILL.md).

The style (sizes, colours, voice) comes from docs/short-style.json; the rules in words are in docs/SHORT_STYLE.md.
Reads the app's databases read-only; writing a render into the app is done by app.mjs (app closed, backup first).

  python scripts/weekly/weekly.py slots                      free YouTube slots in the next 7 days
  python scripts/weekly/weekly.py pick [--limit N] [--skip ids.txt]   clips to use, Must look first, as JSON
  python scripts/weekly/weekly.py look <short> <workdir>     stills sheet + timed lines + info.json for one Short
  python scripts/weekly/weekly.py voice <plan.json>          Michael intro wav(s) for plans with "line"
  python scripts/weekly/weekly.py render <plan.json> [ids]   styled Short(s) into <out>/<short8>.mp4
  python scripts/weekly/weekly.py check <video.mp4>...       automatic checks + check sheet next to each video

A plan file is a JSON list of objects:
  {"short": "<project id>", "out": "<folder>", "opener": "open"|"flash", "open_at": 2.5, "bang": [38.2, 43.5],
   "line": "Michael intro text", "zooms": [[from, to, zoom, x, y], ...], "chat": false, "fix": [["merry time","maritime"]],
   "cam": [x, y, w, h] or false (no webcam), "face": 0.5, "title": "...", "description": "...", "tags": [...], "watermark": true}
Campaign streamers (docs/short-style.json "campaigns", e.g. ohnepixel) get their watermark for the whole video;
"watermark": false leaves it out. pick drops gambling categories and flags clips with gambling words.
All times are seconds inside the Short's cut (0 = the cut's start). x/y/cam are shares of the source picture.
"""
import datetime, json, math, os, re, shutil, sqlite3, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
APP = os.path.join(os.environ["APPDATA"], "Shorts Factory")
SH = os.path.join(APP, "shorts")
STYLE = json.load(open(os.path.join(ROOT, "docs", "short-style.json"), encoding="utf-8"))
VOICE = os.path.join(APP, "tools", "voice-v1")


def db(name):
    return sqlite3.connect(f"file:{os.path.join(APP, name)}?mode=ro", uri=True)


def projects():
    return [json.loads(d) for (d,) in db("shorts/shorts.sqlite").execute("select data from projects")]


def project(key):
    for p in projects():
        if p["id"].startswith(key):
            return p
    sys.exit(f"No Short starts with {key}")


def preset(name):
    row = db("shorts/shorts.sqlite").execute("select data from presets where name=?", (name,)).fetchone()
    return json.loads(row[0]) if row else None


def candidates():
    return {r["id"]: r for r in (json.loads(d) for (d,) in db("captures/captures.sqlite").execute("select data from candidates"))}


def run(args, cwd=None):
    subprocess.run(["ffmpeg", "-y", "-v", "error", *args], check=True, cwd=cwd)


def probe(args):
    return subprocess.run(["ffprobe", "-v", "error", *args], check=True, capture_output=True, text=True).stdout


# ---------------------------------------------------------------- slots and picking
def is_priority(game):
    return bool(re.search(r"grand theft auto (vi|6)|gta ?(vi|6)\b", game or "", re.I))


def campaign(streamer):
    """The clip campaign for this streamer (docs/short-style.json "campaigns"), or None."""
    return (STYLE.get("campaigns") or {}).get((streamer or "").lower().strip())


def gambling_game(game):
    return bool(re.search(STYLE.get("gambling_games") or "$^", game or "", re.I))


def gambling_words(text):
    return bool(re.search(STYLE.get("gambling_words") or "$^", text or "", re.I))


def score(c):
    return max((c.get("insight") or {}).get("speech_score") or 0, c.get("chat_score") or 0)


def must_look(c):  # same rule as mustLook in desktop/clip-quality.ts
    if c.get("bin") or (c.get("review") or "new") != "new" or c.get("status") not in ("ready", "saving", "analysing"):
        return False
    speech = (c.get("insight") or {}).get("speech_score") or 0
    if is_priority(c.get("game") or c.get("game_guess")):
        return speech >= 70 or (c.get("chat_score") or 0) >= 70 or bool(c.get("important"))
    return speech >= 95


def cmd_slots(days=7):
    plan = preset("__posting") or {}
    now = datetime.datetime.now(datetime.timezone.utc)
    end = now + datetime.timedelta(days=days)
    taken = []
    waiting = 0
    for p in projects():
        u = p.get("upload") or {}
        if u.get("publish_at") and u.get("state") != "failed":
            t = datetime.datetime.fromisoformat(u["publish_at"].replace("Z", "+00:00"))
            if now < t < end:
                taken.append(t)
        elif p["status"] == "ready" and p.get("approved_hash") and not u.get("video_id"):
            waiting += 1
    per_day = plan.get("per_day", 0)
    free = max(0, per_day * days - len(taken) - waiting) if plan.get("on") else 0
    out = {"plan": plan, "days": days, "scheduled": len(taken), "approved_waiting": waiting, "free": free,
           "last_scheduled": max(taken).isoformat() if taken else None}
    print(json.dumps(out, indent=1))
    return out


def cmd_pick(limit=80, skip=()):
    shorts = {}
    for p in projects():
        if p["source"].get("kind") == "clip":
            shorts[p["source"]["id"]] = p
    rows = []
    for c in candidates().values():
        if c.get("status") != "ready" or c.get("bin") or c["id"] in skip or c["id"][:8] in skip:
            continue
        # The app decodes every clip once; a feed that broke up during capture freezes the Short (0.71).
        if (c.get("video_check") or {}).get("errors", 0) >= 30:
            continue
        if (c.get("review") or "new") not in ("new", "kept"):
            continue
        if gambling_game(c.get("game") or c.get("game_guess")):
            continue  # campaigns ban gambling anywhere on the page, so it never goes on the channel
        p = shorts.get(c["id"])
        if p and (p["status"] in ("ready", "uploaded", "working") or (p.get("upload") or {}).get("video_id") or p["id"][:8] in skip):
            continue
        rows.append({"clip": c["id"], "short": p["id"] if p else None, "short_status": p["status"] if p else None,
                     "streamer": c.get("streamer"), "game": c.get("game") or c.get("game_guess"), "score": score(c),
                     "must_look": must_look(c), "important": bool(c.get("important")), "kind": (c.get("insight") or {}).get("kind"),
                     "seconds": round(c.get("duration") or 0), "captured": c.get("created_at", "")[:16],
                     "title": (c.get("ai_titles") or [None])[0] if isinstance(c.get("ai_titles"), list) else (c.get("insight") or {}).get("title"),
                     "campaign": bool(campaign(c.get("streamer"))),
                     "gambling_words": gambling_words(" ".join(t.get("text", "") for t in (c.get("transcript") or []))),
                     "speech": " ".join(t.get("text", "") for t in (c.get("transcript") or []))[:400]})
    # campaign streamers first (paid per view), then Must look, then score
    first = lambda r: bool(r["campaign"] and (campaign(r["streamer"]) or {}).get("first"))
    rows.sort(key=lambda r: (not first(r), not r["must_look"], -r["score"], r["captured"]), reverse=False)
    print(json.dumps(rows[:limit], indent=1, ensure_ascii=False))


# ---------------------------------------------------------------- looking at one Short
def info_of(p):
    c = candidates()[p["source"]["id"]]
    s = p["settings"]
    cam = preset("cam2:" + (p.get("context") or {}).get("streamer", "")) or {}
    return {"short": p["id"], "title": p["title"], "streamer": (p.get("context") or {}).get("streamer"),
            "game": (p.get("context") or {}).get("game"), "src": os.path.join(c["dir"], "original.mp4"),
            "start": s["start"], "end": s["end"], "render": os.path.join(SH, p["id"], f"{p['render_version']}.mp4") if p.get("render_version") else None,
            "cam": [cam["cam_x"], cam["cam_y"], cam["cam_w"], cam["cam_h"]] if cam else None, "face": cam.get("cam_face", 0.5) if cam else 0.5,
            "chat_render": s.get("cam_chat") or s.get("layout") == "chat"}


def lines_of(p, fixes=()):
    """Subtitle lines of the Short as (from, to, text), in seconds inside the cut."""
    out = []
    for c in p.get("captions") or []:
        text = c["text"]
        for a, b in fixes:
            text = text.replace(a, b)
        a, b = c["start"] - p["settings"]["start"], c["end"] - p["settings"]["start"]
        if b > 0 and a < p["settings"]["end"] - p["settings"]["start"]:
            out.append((max(0.0, a), b, text))
    return out


def cmd_look(key, work, a=None, b=None):
    """Stills sheet of the whole cut, or of a part of it (a..b seconds inside the cut) to place zooms precisely."""
    p = project(key)
    os.makedirs(work, exist_ok=True)
    i = info_of(p)
    json.dump(i, open(os.path.join(work, "info.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    with open(os.path.join(work, "lines.txt"), "w", encoding="utf-8") as f:
        for x, y, t in lines_of(p):
            f.write(f"{x:6.1f}-{y:6.1f}  {t}\n")
    a = 0.0 if a is None else a
    b = i["end"] - i["start"] if b is None else b
    step = (b - a) / 12
    # 12 stills (4x3) with their time inside the cut and a 10% grid (x/y shares for zoom targets)
    grid = "drawgrid=w=iw/10:h=ih/10:t=1:c=white@0.25," if a or b != i["end"] - i["start"] else ""
    vf = (f"fps=1/{step:.4f},{grid}scale=480:-2,drawtext=fontfile='C\\:/Windows/Fonts/arialbd.ttf':text='%{{eif\\:(t+{a + step / 2:.2f})*10\\:d}}'"
          f":x=8:y=8:fontsize=26:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=4x3:padding=4")
    name = "sheet.jpg" if not grid else f"sheet-{a:g}-{b:g}.jpg"
    run(["-ss", f"{i['start'] + a + step / 2:.3f}", "-t", f"{b - a:.3f}", "-i", i["src"], "-vf", vf, "-frames:v", "1", os.path.join(work, name)])
    print("sheet labels are tenths of a second inside the cut (125 = 12.5 s):", os.path.join(work, name))
    print(json.dumps(i, indent=1, ensure_ascii=False))
    print(open(os.path.join(work, "lines.txt"), encoding="utf-8").read())


# ---------------------------------------------------------------- voice
def cmd_voice(planfile):
    sys.path.insert(0, os.path.join(VOICE, "venv", "Lib", "site-packages"))
    import soundfile as sf
    from kokoro_onnx import Kokoro
    v = STYLE["voice"]
    k = Kokoro(os.path.join(VOICE, "models", "kokoro-v1.0.onnx"), os.path.join(VOICE, "models", "voices-v1.0.bin"))
    for p in json.load(open(planfile, encoding="utf-8")):
        if p.get("opener") != "flash" or not p.get("line"):
            continue
        work = workdir(p)
        a, sr = k.create(p["line"], voice=v["name"], speed=v["speed"], lang=v["lang"])
        sf.write(os.path.join(work, "voice.wav"), a, sr)
        print(p["short"][:8], "voice", round(len(a) / sr, 2), "s", flush=True)


# ---------------------------------------------------------------- render
L = STYLE["layout"]
ENC = ["-r", str(L["fps"]), "-c:v", "libx264", "-preset", STYLE["encode"]["preset"], "-crf", str(STYLE["encode"]["crf"]),
       "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", STYLE["encode"]["audio_bitrate"], "-ar", "48000"]
STOP = set("the a an and but or of to in on at it is was i i'm you we he she they that this my your his her our with for be just so like gonna its it's im".split())


def workdir(p):
    w = os.path.abspath(os.path.join(p["out"], "work", p["short"][:8]))
    os.makedirs(w, exist_ok=True)
    return w


def ts(s):
    s = max(0, s)
    return f"{int(s // 3600)}:{int(s % 3600 // 60):02d}:{s % 60:05.2f}"


def styled(text):
    """Uppercase, the strongest word (longest non-filler word) in the keyword colour."""
    text = re.sub(r"\{[^}]*\}|>>|^- ", "", text).strip().upper()
    words = text.split()
    cands = [w for w in words if re.sub(r"[^A-Z']", "", w).lower() not in STOP and len(re.sub(r"[^A-Z]", "", w)) >= 3]
    key = max(cands, key=lambda w: len(re.sub(r"[^A-Z]", "", w))) if cands else None
    col = STYLE["captions"]["keyword_colour"]
    return " ".join("{\\c" + col + "}" + w + "{\\c&HFFFFFF&}" if w is key else w for w in words)


def weight(t0, t1):
    r = STYLE["zoom"]["ramp"]
    s = f"clip(min((it-{t0})/{r},({t1}-it)/{r}),0,1)"
    return f"({s}*{s}*(3-2*{s}))"


def zoompan(punches, h):
    if not punches:
        return f"scale=1080:{h},fps={L['fps']}"
    W = "+".join(weight(a, b) for a, b, *_ in punches)
    z = "1+" + "+".join(f"{z - 1}*{weight(a, b)}" for a, b, z, *_ in punches)
    cx = f"(0.5*(1-({W}))+" + "+".join(f"{x}*{weight(a, b)}" for a, b, _, x, _y in punches) + ")"
    cy = f"(0.5*(1-({W}))+" + "+".join(f"{y}*{weight(a, b)}" for a, b, _, _x, y in punches) + ")"
    return (f"zoompan=z='{z}':x='clip({cx}*iw-iw/zoom/2,0,iw-iw/zoom)':y='clip({cy}*ih-ih/zoom/2,0,ih-ih/zoom)'"
            f":d=1:s=1080x{h}:fps={L['fps']}")


def holes_cut(src, start, length):
    """Port of desktop/av-sync.ts: the setpts that closes the sound holes of old captures in the picture."""
    out = probe(["-select_streams", "a:0", "-read_intervals", f"{max(0, start - 1)}%{start + length * 1.05 + 1}",
                 "-show_entries", "frame=pts_time,nb_samples:stream=sample_rate", "-of", "compact=p=0", src])
    rows = [dict(kv.split("=", 1) for kv in line.split("|") if "=" in kv) for line in out.splitlines()]
    rate0 = next((float(r["sample_rate"]) for r in rows if "sample_rate" in r and "pts_time" not in r), 0)
    holes, end = [], None
    for r in rows:
        try:
            pts, n = float(r["pts_time"]), float(r["nb_samples"])
        except (KeyError, ValueError):
            continue
        rate = float(r.get("sample_rate", rate0) or rate0)
        if n <= 0 or rate <= 0:
            continue
        if end is not None and pts - end > 0.004:
            holes.append((end, pts - end))
        end = pts + n / rate
    inp, used = length, []
    for at, gap in sorted(holes):
        if at <= start + 0.001:
            continue
        if at >= start + inp:
            break
        used.append((at, gap))
        inp += gap
    if sum(g for _, g in used) < 0.02:
        return length, None
    terms = "+".join(f"gte(T-STARTT\\,{at - start + gap / 2:.4f})*{gap:.4f}" for at, gap in used)
    return round(inp, 3), f"setpts=PTS-STARTPTS-({terms})/TB"


def header(capv, chat, wm_colour="&H00F0369B&"):
    c = STYLE["captions"]
    size, ml, mr = (c["chat_size"], 40, L["chat_width"] + 46) if chat else (c["size"], 70, 70)
    return f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,{c['font']},{size},&H00FFFFFF,&H00FFFFFF,&H00101010,&H88000000,-1,0,0,0,100,100,0,0,1,{c['outline']},2,2,{ml},{mr},{capv},1
Style: CornerL,Arial,27,&H30FFFFFF,&H30FFFFFF,&H50101010,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,7,96,30,44,1
Style: CornerR,Arial,27,&H30FFFFFF,&H30FFFFFF,&H50101010,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,9,30,30,44,1
Style: Tag,{c['font']},58,&H00101010,&H00101010,&H0000E5FF,&H0000E5FF,-1,0,0,0,100,100,0,0,3,14,0,5,40,40,0,1
Style: Watermark,{c['font']},84,{wm_colour},{wm_colour},&H00FFFFFF,&H90000000,-1,0,0,0,100,100,2,0,1,5,3,5,0,0,0,1
Style: Rewind,Arial,80,&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,6,0,5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""


def render_one(plan):
    p = project(plan["short"])
    i = info_of(p)
    sound = ["-i", i["render"]] if i["render"] and os.path.exists(i["render"]) else None
    if not sound:  # preview only: the app's render has the music removed, so the final version needs it
        if not plan.get("preview"):
            sys.exit(f"{p['id'][:8]}: render the Short in the app first (its sound has the music removed). Add \"preview\": true to try without.")
        print(p["id"][:8], "PREVIEW: sound straight from the stream (music not removed)", flush=True)
        sound = ["-ss", str(i["start"]), "-t", f"{i['end'] - i['start']:.3f}", "-i", i["src"]]
    work = workdir(plan)
    out = os.path.abspath(os.path.join(plan["out"], f"{p['id'][:8]}.mp4"))
    if os.path.isdir(os.path.join(SH, p["id"], "fonts")):
        shutil.copytree(os.path.join(SH, p["id"], "fonts"), os.path.join(work, "fonts"), dirs_exist_ok=True)
    dur = i["end"] - i["start"]
    cam = i["cam"] if plan.get("cam") is None else (plan["cam"] or None)  # "cam": false = no webcam
    face, chat = plan.get("face", i["face"]), bool(plan.get("chat"))
    H, CH, SEAM, BG = L["height"], L["cam_height"], L["seam"], L["background"]
    zooms = plan.get("zooms") or []
    if cam:  # no punch-ins on the streamer's own cam inside the game: it's already big on top
        cx, cy, cw, chh = cam
        zooms = [z for z in zooms if not (cx - .03 <= z[3] <= cx + cw + .03 and cy - .03 <= z[4] <= cy + chh + .03)]
    inp, sync = holes_cut(i["src"], i["start"], dur)
    pre = f"[0:v]{sync},fps={L['fps']}" if sync else f"[0:v]fps={L['fps']}"
    if cam:
        W = 1080 - L["chat_width"] - 6 if chat else 1080
        camf = (f"[c]crop=trunc(iw*{cam[2]}/2)*2:trunc(ih*{cam[3]}/2)*2:iw*{cam[0]}:ih*{cam[1]},scale={W}:{CH}:force_original_aspect_ratio=increase,"
                f"crop={W}:{CH}:max(0\\,min(in_w-out_w\\,in_w*{face}-out_w/2)):(in_h-out_h)/2")
        camf += (f"[face];[1:v]fps={L['fps']},crop=378:700:702:1220,scale={L['chat_width']}:{CH},setsar=1[chat];"
                 f"color=c={BG}:s=6x{CH}:r={L['fps']}[gap];[face][gap][chat]hstack=3:shortest=1[cam]" if chat else "[cam]")
        rest = H - CH - SEAM
        fc = (f"{pre},split=3[c][g][b];{camf};[b]scale=1080:{rest}:force_original_aspect_ratio=increase,crop=1080:{rest},boxblur={L['game_blur']}:2,eq=brightness=-0.08[back];"
              f"[g]{zoompan(zooms, 608)}[game];[back][game]overlay=0:{800 - CH - SEAM}[low];"
              f"color=c={BG}:s=1080x{SEAM}:r={L['fps']},drawbox=x=0:y=2:w=1080:h=4:color={L['seam_colour']}@1:t=fill[seam];"
              f"[cam][seam][low]vstack=3,setsar=1[v]")
        capv = H - CH + 26
    else:  # no webcam: the whole game big in the middle on the blurred fill, captions under it
        fc = (f"{pre},split=2[g][b];[b]scale=1080:{H}:force_original_aspect_ratio=increase,crop=1080:{H},boxblur={L['game_blur']}:2,eq=brightness=-0.08[back];"
              f"[g]{zoompan(zooms, 608)}[game];[back][game]overlay=0:520,setsar=1[v]")
        capv = 700
    run(["-ss", str(i["start"]), "-t", str(inp), "-i", i["src"], *sound, "-filter_complex", fc,
         "-map", "[v]", "-map", "1:a", *ENC, "-t", f"{dur:.3f}", "base.mp4"], work)
    camp = campaign(i["streamer"]) if plan.get("watermark", True) else None
    hdr = header(capv, chat, (camp or {}).get("colour", "&H00F0369B&"))
    # campaign watermark (e.g. @ohnepixel): big, readable, the whole video, in the free strip under the game
    wm = (lambda end: f"Dialogue: 3,0:00:00.00,{ts(end)},Watermark,,0,0,0,,{{\\pos(540,1478)}}{camp['watermark']}\n") if camp and camp.get("watermark") else (lambda end: "")
    co = STYLE["corners"]
    corners = lambda end: (f"Dialogue: 1,0:00:00.00,{ts(end)},CornerL,,0,0,0,,{co['left']}\n"
                           f"Dialogue: 1,0:00:00.00,{ts(end)},CornerR,,0,0,0,,{co['right']}\n")
    badge = os.path.join(ROOT, co["badge"])
    bs = co["badge_size"]
    finish = lambda src, ass_start=None: ["-i", badge, "-filter_complex",
                                          f"[1:v]scale={bs}:{bs},format=rgba,colorchannelmixer=aa=0.85[bd];[0:v][bd]overlay=28:28,ass=final.ass:fontsdir=fonts[v]",
                                          "-map", "[v]", "-map", "0:a", *ENC, "-movflags", "+faststart", out]
    caps = lines_of(p, plan.get("fix", []))
    if plan.get("opener", "open") == "open":
        o0 = float(plan.get("open_at", 0))
        end = dur - o0
        ev = [(max(a, o0) - o0, b - o0, styled(x)) for a, b, x in caps if b > o0 + 0.05]
        open(os.path.join(work, "final.ass"), "w", encoding="utf-8").write(
            hdr + corners(end) + wm(end) + "".join(f"Dialogue: 0,{ts(a)},{ts(b)},Caption,,0,0,0,,{x}\n" for a, b, x in sorted(ev)))
        run(["-ss", str(o0), "-i", "base.mp4", *finish("base.mp4")], work)
        return out, end
    # flash-forward: payoff in a yellow frame, tape rewind, then the Michael intro over a held first frame + whole clip
    ff = STYLE["flash_forward"]
    v = STYLE["voice"]
    b0, b1 = plan["bang"]
    bang, rew = b1 - b0, ff["rewind_seconds"]
    K = b1 / rew
    wav = os.path.join(work, "voice.wav")
    vod = float(probe(["-show_entries", "format=duration", "-of", "csv=p=0", wav]).strip())
    voend = vod + 0.45
    quiet = next((a for a, b, x in caps if a > 0.3), 0.0)  # the streamer's first words
    pad = min(plan.get("maxpad", 2.0), max(0.0, voend - quiet))
    duck = f"volume='min(1,{v['duck_to']}+{1 - v['duck_to']}*max(0,(t-{voend:.2f})/0.5))':eval=frame"
    fc = (f"[0:v]split=3[v1][v2][v3];[0:a]asplit=3[a1][a2][a3];"
          f"[v1]trim={b0}:{b1},setpts=PTS-STARTPTS[bv0];[a1]atrim={b0}:{b1},asetpts=PTS-STARTPTS,afade=t=out:st={bang - 0.12:.2f}:d=0.12[ba];"
          f"[bv0]drawbox=x=0:y=0:w=iw:h=ih:color={ff['border_colour']}@1:t={ff['border']}[bv];"
          f"[v2]trim=0:{b1},setpts=PTS/{K:.3f},fps={L['fps']},reverse,trim=0:{rew},setpts=PTS-STARTPTS,eq=saturation=0.15:contrast=1.25:brightness=0.03,noise=alls=40:allf=t,"
          f"drawbox=x=0:y='mod(t*2600\\,1920)':w=iw:h=26:color=white@0.35:t=fill,drawbox=x=0:y='mod(t*1700+700\\,1920)':w=iw:h=12:color=white@0.25:t=fill[rv];"
          f"[a2]anullsink;aevalsrc=exprs='0.16*sin(2*PI*(2400*t-900*t*t))+0.06*(random(0)*2-1)|0.16*sin(2*PI*(2400*t-900*t*t))+0.06*(random(1)*2-1)':s=48000:d={rew},"
          f"afade=t=in:d=0.05,afade=t=out:st={rew - 0.15:.2f}:d=0.15[ra];"
          f"[v3]tpad=start_duration={pad:.2f}:start_mode=clone[mv];[a3]adelay={int(pad * 1000)}:all=1,{duck}[mbg];"
          f"[1:a]aresample=48000,adelay=150:all=1,volume={v['gain']}[vo];[mbg][vo]amix=inputs=2:normalize=0:duration=first[ma];"
          f"[bv][ba][rv][ra][mv][ma]concat=n=3:v=1:a=1[cv][ca]")
    run(["-i", "base.mp4", "-i", wav, "-filter_complex", fc, "-map", "[cv]", "-map", "[ca]", *ENC, "joined.mp4"], work)
    off = bang + rew
    ev = []
    for a, b, txt in caps:  # the flash-forward
        if b > b0 + 0.05 and a < b1 - 0.05:
            ev.append((max(a, b0) - b0, min(b, b1) - b0, styled(txt)))
    for a, b, txt in caps:  # the clip after the intro
        a, b = a + off + pad, b + off + pad
        if b > off + voend + 0.05:
            ev.append((max(a, off + voend), b, styled(txt)))
    words = plan["line"].split()
    chunks, cur = [], []
    for w in words:
        cur.append(w)
        if len(cur) >= 4 or w[-1] in ".,?!":
            chunks.append(" ".join(cur))
            cur = []
    if cur:
        chunks.append(" ".join(cur))
    tt, span = off + 0.15, voend - 0.6
    for n, c in enumerate(chunks):
        dd = span * len(c.split()) / len(words)
        ev.append((tt, off + voend if n == len(chunks) - 1 else tt + dd, styled(c.replace("...", "…"))))
        tt += dd
    end = off + pad + dur
    rw = "{\\p1}m 0 0 l 60 -40 60 40 m 60 0 l 120 -40 120 40{\\p0}"
    labels = (f"Dialogue: 2,0:00:00.00,{ts(bang)},Tag,,0,0,0,,{{\\pos(540,120)\\fad(150,0)}}{ff['label']}\n"
              f"Dialogue: 2,{ts(bang)},{ts(bang + rew + 0.25)},Rewind,,0,0,0,,{{\\pos(540,880)}}{rw}\n"
              f"Dialogue: 2,{ts(bang)},{ts(bang + rew + 0.25)},Tag,,0,0,0,,{{\\pos(540,1010)}}{ff['rewind_label']}\n")
    open(os.path.join(work, "final.ass"), "w", encoding="utf-8").write(
        hdr + corners(end) + wm(end) + labels + "".join(f"Dialogue: 0,{ts(a)},{ts(b)},Caption,,0,0,0,,{x}\n" for a, b, x in sorted(ev)))
    run(["-i", "joined.mp4", *finish("joined.mp4")], work)
    return out, end


def cmd_render(planfile, only=()):
    plans = json.load(open(planfile, encoding="utf-8"))
    for plan in plans:
        if only and plan["short"][:8] not in only:
            continue
        try:
            out, end = render_one(plan)
            print(plan["short"][:8], "rendered", f"{end:.1f}s", out, flush=True)
        except (subprocess.CalledProcessError, SystemExit, KeyError, ValueError) as e:
            print(plan["short"][:8], "FAILED", e, flush=True)


# ---------------------------------------------------------------- checks
def cmd_check(files):
    c = STYLE["checks"]
    worst = 0
    for f in files:
        problems = []
        s = json.loads(probe(["-show_entries", "stream=codec_type,width,height,r_frame_rate,duration:format=duration", "-of", "json", f]))
        v = next((x for x in s["streams"] if x["codec_type"] == "video"), None)
        a = next((x for x in s["streams"] if x["codec_type"] == "audio"), None)
        dur = float(s["format"]["duration"])
        if not v or (int(v["width"]), int(v["height"])) != (1080, 1920):
            problems.append(f"picture is not 1080x1920 ({v and v['width']}x{v and v['height']})")
        if not a:
            problems.append("no sound")
        if not c["min_seconds"] <= dur <= c["max_seconds"]:
            problems.append(f"length {dur:.1f}s outside {c['min_seconds']}-{c['max_seconds']}s")
        if v and a and abs(float(v.get("duration", dur)) - float(a.get("duration", dur))) > c["max_av_gap"]:
            problems.append(f"picture {float(v['duration']):.2f}s vs sound {float(a['duration']):.2f}s")
        lufs = None
        if a:
            r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", f, "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True)
            m = re.findall(r"I:\s+(-?[\d.]+) LUFS", r.stderr)
            lufs = float(m[-1]) if m else None
            if lufs is None or not c["loudness_min"] <= lufs <= c["loudness_max"]:
                problems.append(f"loudness {lufs} LUFS outside {c['loudness_min']}..{c['loudness_max']}")
            r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", f, "-af", "silencedetect=n=-45dB:d=2.5", "-f", "null", "-"], capture_output=True, text=True)
            if "silence_start" in r.stderr:
                problems.append("silent for 2.5 s or more somewhere")
        sheet = os.path.splitext(f)[0] + "-check.jpg"
        step = dur / 8.3
        run(["-ss", f"{step / 3:.2f}", "-i", f, "-vf", f"fps=1/{step:.3f},scale=270:-2,tile=8x1:padding=4", "-frames:v", "1", sheet])
        worst = max(worst, len(problems))
        print(json.dumps({"file": f, "seconds": round(dur, 1), "loudness": lufs, "problems": problems, "sheet": sheet}, ensure_ascii=False))
    sys.exit(1 if worst else 0)


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        sys.exit(__doc__)
    if a[0] == "slots":
        cmd_slots()
    elif a[0] == "pick":
        lim = int(a[a.index("--limit") + 1]) if "--limit" in a else 80
        skip = set(open(a[a.index("--skip") + 1]).read().split()) if "--skip" in a else set()
        cmd_pick(lim, skip)
    elif a[0] == "look":
        cmd_look(a[1], a[2], *(float(x) for x in a[3:5]))
    elif a[0] == "voice":
        cmd_voice(a[1])
    elif a[0] == "render":
        cmd_render(a[1], set(a[2:]))
    elif a[0] == "check":
        cmd_check(a[1:])
    else:
        sys.exit(__doc__)
