import { test, expect, _electron } from "@playwright/test";
import { readFile, readdir, rename } from "node:fs/promises";
import path from "node:path";
import manifest from "../../package.json" with { type: "json" };
import { createHash } from "node:crypto";

const executable = path.resolve(
  process.env.SHORTS_FACTORY_EXECUTABLE ??
    ".desktop-build/Shorts Factory/Shorts Factory.exe",
);

test("portable Windows app opens itself and saves/copies a private local report", async () => {
  const profile = path.resolve("test-results/desktop-profile");
  const application = await _electron.launch({
    executablePath: executable,
    env: {
      ...process.env,
      PATH: "",
      NODE_PATH: "",
      NODE_OPTIONS: "",
      SHORTS_FACTORY_PROFILE: profile,
    },
  });
  let studioUrl = "";
  try {
    const page = await application.firstWindow();
    await expect(
      page.getByRole("status", {name:"App status"}),
    ).toBeVisible({ timeout: 20000 });
    studioUrl = page.url();
    expect(new URL(studioUrl).hostname).toBe("127.0.0.1");
    await expect(
      page.getByRole("button", { name: "Feedback" }),
    ).toBeVisible();
    // Theme: follows Windows at first; the button goes light → dark and the page colours follow.
    expect(await page.evaluate(()=>document.documentElement.dataset.theme)).toBe('system');
    await page.getByRole('button',{name:/^Theme:/}).click();await page.getByRole('button',{name:/^Theme:/}).click();
    expect(await page.evaluate(()=>document.documentElement.dataset.theme)).toBe('dark');
    expect(await page.evaluate(()=>getComputedStyle(document.documentElement).backgroundColor)).not.toBe('rgb(245, 246, 243)');
    await page.getByRole('button',{name:/^Theme:/}).click();expect(await page.evaluate(()=>document.documentElement.dataset.theme)).toBe('system');
    // A fresh profile lists what is still missing on Home, each with its own button.
    const setup = page.getByRole("region", { name: "Finish setting up" });
    await expect(setup.getByRole("button", { name: "Install AI writer" })).toBeVisible({ timeout: 10000 });
    await expect(setup.getByText("YouTube connection")).toBeVisible();
    await page.getByRole("button", { name: "Feedback" }).click();
    await expect(page.getByLabel('Where?',{exact:true})).toHaveValue('Home');
    await page.getByLabel('Bug, idea or change',{exact:true}).fill('Test report: studio connection\nClicked a button. token=example-only');
    await page.getByRole('button',{name:'Copy for chat',exact:true}).click();
    await expect(page.getByText('Copied and saved. Paste it into your Codex or Claude chat.')).toBeVisible();
    const files=await readdir(path.join(profile,'reports'));
    const saved=JSON.parse(await readFile(path.join(profile,'reports',files.at(-1)!),'utf8'));
    expect(saved.summary).toBe('Test report: studio connection');
    expect(saved.location).toBe('Home');
    expect(JSON.stringify(saved)).not.toContain('example-only');
    await page.locator('summary').filter({hasText:'App details'}).click();
    await expect(page.locator('pre')).not.toContainText('example-only');
    const copied = await application.evaluate(({ clipboard }) =>
      clipboard.readText(),
    );
    expect(copied).toContain("Shorts Factory feedback");
    expect(copied).not.toContain("example-only");
    await page.screenshot({ path: "test-results/desktop-report.png" });
    await page.getByRole("button", { name: "Close feedback" }).click();
    // Renderer has no Node or unrestricted IPC access.
    expect(
      await page.evaluate(
        () => typeof (window as unknown as { require?: unknown }).require,
      ),
    ).toBe("undefined");
    const navigated = await page.evaluate(async () => {
      try {
        await fetch("https://example.com");
        return true;
      } catch {
        return false;
      }
    });
    expect(navigated).toBe(false);
  } finally {
    await application.close();
  }
  // Closing the program must stop its engine, not leave a background service running.
  await expect
    .poll(async () => {
      try {
        await fetch(new URL("/health/live", studioUrl), {
          signal: AbortSignal.timeout(500),
        });
        return "running";
      } catch {
        return "stopped";
      }
    })
    .toBe("stopped");
});

test("owner can import directly, preview/seek, reopen the library and remove only the app copy", async () => {
  const source = path.resolve("tests/fixtures/owned-test.mp4");
  const original = createHash("sha256")
    .update(await readFile(source))
    .digest("hex");
  const profile = path.resolve("test-results/library-profile");
  const launch = () =>
    _electron.launch({
      executablePath: executable,
      env: {
        ...process.env,
        PATH: "",
        NODE_PATH: "",
        NODE_OPTIONS: "",
        SHORTS_FACTORY_PROFILE: profile,
      },
    });
  let application = await launch();
  try {
    let page = await application.firstWindow();
    await page.getByRole("button",{name:"Library",exact:true}).click();
    await page.getByRole('heading',{name:'Clips',exact:true}).waitFor();await page.getByRole('button',{name:'Videos',exact:true}).click();
    await expect(
      page.getByRole("heading", { name: "Library", exact:true }),
    ).toBeVisible({ timeout: 20000 });
    await application.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, source);
    await page
      .getByRole("button", { name: "Import file", exact: true })
      .click();
    await expect(page.getByRole("checkbox", {name: /I own this recording/})).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "owned-test.mp4", exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.locator('.recording-thumbnail img')).toHaveCount(1,{timeout:20000});
    await expect.poll(()=>page.locator('.recording-thumbnail img').evaluate(element=>(element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await page.getByRole('button',{name:'Grid view',exact:true}).click();
    await expect(page.locator('.library-workspace')).toHaveClass(/library-grid/);
    const video = page.locator("video");
    await expect
      .poll(() =>
        video.evaluate((element) => ({
          width: (element as HTMLVideoElement).videoWidth,
          height: (element as HTMLVideoElement).videoHeight,
          duration: (element as HTMLVideoElement).duration,
        })),
      )
      .toEqual({ width: 640, height: 360, duration: 2 });
    await video.evaluate((element) => {
      (element as HTMLVideoElement).currentTime = 1;
    });
    await expect
      .poll(() =>
        video.evaluate((element) => {
          const player = element as HTMLVideoElement;
          return {
            seeking: player.seeking,
            ready: player.readyState >= 3,
            time: player.currentTime,
          };
        }),
      )
      .toEqual({ seeking: false, ready: true, time: 1 });
    await page
      .getByRole("heading", { name: "Library", exact:true })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: "test-results/local-video-library.png",
      fullPage: true,
    });
    await page.getByRole("button", { name: "Feedback" }).click();
    await page.locator('summary').filter({hasText:'App details'}).click();
    await expect(page.locator("pre")).not.toContainText("owned-test.mp4");
    await expect(page.locator("pre")).not.toContainText(source);
    await page.getByRole("button", { name: "Close feedback" }).click();
    await application.close();
    application = await launch();
    page = await application.firstWindow();
    await page.getByRole("button",{name:"Library",exact:true}).click();
    await page.getByRole('heading',{name:'Clips',exact:true}).waitFor();await page.getByRole('button',{name:'Videos',exact:true}).click();
    await expect(
      page.getByRole("heading", { name: "owned-test.mp4", exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.locator("video")).toBeVisible();
    await expect(page.getByRole("button",{name:"Grid view",exact:true})).toHaveAttribute("aria-pressed","true");
    await expect(page.getByRole("button", {name: /Revoke permission/})).toHaveCount(0);
    await application.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({
        response: 1,
        checkboxChecked: false,
      });
    });
    await page
      .getByRole("button", { name: "Remove local copy", exact: true })
      .click();
    await expect(
      page.getByText("No videos yet."),
    ).toBeVisible();
    expect(await readdir(path.join(profile, "library/media"))).toEqual([]);
    expect(
      createHash("sha256")
        .update(await readFile(source))
        .digest("hex"),
    ).toBe(original);
  } finally {
    await application.close();
  }
});

test("failed startup offers reporting and recovers with Try again", async () => {
  const engine = path.join(
    path.dirname(executable),
    "resources/app/services/api/src/server.runtime.mjs",
  );
  const parked = engine + ".test-disabled";
  await rename(engine, parked);
  let application: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  try {
    application = await _electron.launch({
      executablePath: executable,
      env: {
        ...process.env,
        SHORTS_FACTORY_PROFILE: path.resolve("test-results/recovery-profile"),
      },
    });
    const page = await application.firstWindow();
    await expect(
      page.getByRole("heading", { name: "Your studio couldn’t start." }),
    ).toBeVisible({ timeout: 20000 });
    await page.getByRole("button", { name: "Copy for chat" }).click();
    await expect(
      page.getByText("Copied. Paste it into your Codex or Claude chat."),
    ).toBeVisible();
    await rename(parked, engine);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(
      page.getByRole("status", {name:"App status"}),
    ).toBeVisible({ timeout: 20000 });
  } finally {
    await application?.close();
    try {
      await rename(parked, engine);
    } catch {}
  }
});

test("private update setup is in-app, reports its real version, and rejects invalid credentials without saving them", async () => {
  const profile = path.resolve("test-results/update-profile");
  const application = await _electron.launch({
    executablePath: executable,
    env: { ...process.env, SHORTS_FACTORY_PROFILE: profile },
  });
  try {
    const page = await application.firstWindow();
    await expect(
      page.getByRole("status", {name:"App status"}),
    ).toBeVisible({ timeout: 20000 });
    await page.getByRole("button", { name: "Updates", exact: true }).click();
    await expect(
      page.getByText(`Installed version: ${manifest.version}`),
    ).toBeVisible();
    await expect(
      page.getByText("One-time private access", { exact: true }),
    ).toBeVisible();
    // Update notes: every earlier version's notes are listed (built in when the release page can't be reached).
    const notes = page.getByRole("region", { name: "Update notes" });
    await expect(notes.getByRole("heading", { name: "Previous updates" })).toBeVisible();
    await expect(notes.getByRole("heading", { name: new RegExp(`^${manifest.version.replace(/\./g, "\\.")} · installed`) })).toBeVisible();
    await expect(notes.getByRole("heading", { name: /^0\.44\.0/ })).toBeVisible();
    await page.getByLabel("Private update access token").fill("not-a-token");
    await page
      .getByRole("button", { name: "Connect private updates", exact: true })
      .click();
    await expect(
      page.getByText(/Couldn’t connect. Check that the token/),
    ).toBeVisible();
    await expect(page.getByLabel("Private update access token")).toHaveValue(
      "",
    );
    expect((await readdir(profile)).includes("private-update-access.bin")).toBe(
      false,
    );
    await page.getByRole("button", { name: "Close updates" }).click();
    await page.getByRole("button", { name: "Feedback" }).click();
    await page.locator('summary').filter({hasText:'App details'}).click();
    await expect(page.locator("pre")).not.toContainText("not-a-token");
    await expect(page.locator("pre")).toContainText(manifest.version);
  } finally {
    await application.close();
  }
});


test("watchlist saves channels, filters platforms, opens browser links and survives reopening",async()=>{
  const profile = path.resolve('test-results/watchlist-profile');
  // A pretend Twitch answer for the streamer finder: the check never asks the real Twitch.
  const top=JSON.stringify({categories:['Just Chatting','World of Warcraft'],streams:[{login:'top_streamer',name:'Top Streamer',viewers:1234,title:'Synthetic stream'},{login:'username_only',name:'username_only',viewers:99,title:'Already added'}]});
  const launch = ()=>_electron.launch({executablePath:executable,env:{...process.env,SHORTS_FACTORY_PROFILE:profile,SHORTS_FACTORY_TWITCH_TOP_TEST:top}});
  let application = await launch();
  try {
    let page=await application.firstWindow();
    await page.getByRole('button',{name:'Open watch streams',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Watch streams',exact:true})).toBeVisible();
    await page.evaluate(async()=>{const current=await window.shortsFactory!.getWatchlist();if(current.ok)for(const item of current.value)await window.shortsFactory!.removeWatchedStream(item.id);});
    const add=async(url:string,name:string)=>{
      await page.getByRole('button',{name:'Add stream',exact:true}).click();
      await page.getByLabel('Twitch username or link',{exact:true}).fill(url);
      await page.getByLabel('Display name (optional)',{exact:true}).fill(name);
      await page.getByRole('button',{name:'Save stream',exact:true}).click();
    };
    await add('https://twitch.tv/test_streamer?tracking=ignored','Gameplay test');
    const twitch=page.getByRole('article',{name:'Gameplay test',exact:true});
    await expect(twitch).toBeVisible();
    // Streams are grouped: clipping now, live, offline. A stream that is not live or captured is under Offline.
    await expect(page.getByRole('region',{name:'Offline',exact:true}).getByRole('article',{name:'Gameplay test',exact:true})).toBeVisible();
    await expect(page.getByRole('region',{name:'Clipping now',exact:true})).toHaveCount(0);
    await add('https://youtube.com/@TestCreator','Test Creator');
    await expect(page.getByText('2 streams',{exact:true})).toBeVisible();
    await page.getByLabel('Platform',{exact:true}).selectOption('youtube');
    await expect(twitch).toHaveCount(0);
    await expect(page.getByRole('article',{name:'Test Creator',exact:true})).toBeVisible();
    await page.getByLabel('Platform',{exact:true}).selectOption('all');
    await application.evaluate(({shell})=>{shell.openExternal=async url=>{if(url !== 'https://www.twitch.tv/test_streamer')throw new Error('Unexpected URL');};});
    await twitch.getByText('More',{exact:true}).click();
    await twitch.getByRole('button',{name:'Open on Twitch ↗',exact:true}).click();
    await page.screenshot({path:'test-results/watch-streams.png',fullPage:true});
    await application.close();application=await launch();page=await application.firstWindow();
    await page.getByRole('button',{name:'Watch streams',exact:true}).click();
    await expect(page.getByText('2 streams',{exact:true})).toBeVisible();
    const saved=page.getByRole('article',{name:'Gameplay test',exact:true});
    await saved.getByText('More',{exact:true}).click();await saved.getByRole('button',{name:'Remove',exact:true}).click();
    await expect(page.getByText('1 stream',{exact:true})).toBeVisible();
    const youtube=page.getByRole('article',{name:'Test Creator',exact:true});
    await youtube.getByText('More',{exact:true}).click();await youtube.getByRole('button',{name:'Remove',exact:true}).click();
    await expect(page.getByRole('heading',{name:'No streams yet.',exact:true})).toBeVisible();
    // A bare username is enough, and the finder adds the top live streamers of a category with one press.
    await add('Username_Only','Username only');
    await expect(page.getByRole('article',{name:'Username only',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Add stream',exact:true}).click();
    await page.locator('.add-stream-dialog').getByText('Find streamers: top 5 live per category',{exact:true}).click();
    await page.getByRole('group',{name:'Categories',exact:true}).getByRole('button',{name:'World of Warcraft',exact:true}).click();
    const top5=page.getByRole('list',{name:'Top streams in World of Warcraft',exact:true});
    await expect(top5.getByText('Added',{exact:true})).toBeVisible();
    await top5.getByRole('button',{name:'Add Top Streamer',exact:true}).click();
    await expect(top5.getByText('Added',{exact:true})).toHaveCount(2);
    await page.getByRole('button',{name:'Close add stream',exact:true}).click();
    await expect(page.getByRole('article',{name:'Top Streamer',exact:true})).toBeVisible();
  } finally {await application.close();}
});
