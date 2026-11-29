import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

test("local studio shows real API status and fits desktop and mobile", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await expect(
    page.getByRole("status", {name:"App status"}),
  ).toHaveText("Ready");
  await expect(
    page.getByRole("heading", { name: "Home", exact:true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {name:"Open watch streams", exact:true}),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/studio-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("button", { name: "Open library" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/studio-mobile.png",
    fullPage: true,
  });
  expect(await page.locator('body').innerText()).not.toMatch(/Your footage|Your computer|No paid|No terminal|subscriptions/i);
  await page.getByRole('button',{name:'Open library',exact:true}).click();
  await page.getByRole('heading',{name:'Clips',exact:true}).waitFor();await page.getByRole('button',{name:'Videos',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Library',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Home',exact:true}).click();
  await page.getByRole('button',{name:'Open watch streams',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Watch streams',exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});

test("problem reports can be downloaded even when the engine cannot be reached", async ({
  page,
}) => {
  await page.route("**/v1/system/status", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("status", {name:"App status"})).toHaveText("Offline");
  await page.getByRole("button", { name: "Feedback" }).click();
  await page
    .getByLabel("Bug, idea or change", { exact: true })
    .fill("Connection is unavailable");
  await expect(page.getByLabel('Where?',{exact:true})).toHaveValue('Home');
  await page.locator('summary').filter({hasText:'App details'}).click();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download report", exact: true }).click();
  const download = await downloaded;
  const saved = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(saved.studio.connection).toBe("error");
  expect(
    saved.recent_events.some(
      (event: { code: string }) => event.code === "connection_failed",
    ),
  ).toBe(true);
  expect(saved.summary).toBe("Connection is unavailable");
});

test("connection failure offers a retry and recovers", async ({ page }) => {
  await page.route("**/v1/system/status", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("status", {name:"App status"})).toHaveText("Offline");
  await expect(page.getByRole("alert")).toContainText("Can’t reach");
  await page.unroute("**/v1/system/status");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("status", {name:"App status"}),
  ).toBeVisible();
});

test("Python worker checks the real local API without processing work", async () => {
  const output = execFileSync("python", ["workers/media/worker.py", "--once"], {
    encoding: "utf8",
  });
  expect(output).toContain("API connected");
  expect(output).toContain("no media was processed");
});


test("large library scrolls in list/grid, preserves selection and remembers view on mobile", async ({page}) => {
  await page.addInitScript(() => {
    const videos = Array.from({length:48},(_,index)=>({
      id:`00000000-0000-4000-8000-${String(index).padStart(12,'0')}`,
      name:`Recording ${String(index+1).padStart(2,'0')}.mp4`,bytes:1048576,
      imported_at:'2026-11-14T12:00:00Z',status:'ready',source_type:'file',
      duration_ms:120000,width:1920,height:1080,video_codec:'AVC',audio_codec:'AAC',frame_rate:60,
      preview_url:'studio-media://library/unavailable-test-preview',
    }));
    Object.defineProperty(window,'shortsFactory',{value:{
      getLibrary:async()=>({ok:true,value:{videos,current_import:null}}),
      getThumbnail:async()=>null,
      onLibraryChanged:()=>()=>{},onImportProgress:()=>()=>{},
      getUpdateStatus:async()=>null,onUpdateStatus:()=>()=>{},
    }});
  });
  await page.setViewportSize({width:1440,height:1000});
  await page.goto('/');
  await page.getByRole('button',{name:'Library',exact:true}).click();
  await page.getByRole('heading',{name:'Clips',exact:true}).waitFor();await page.getByRole('button',{name:'Videos',exact:true}).click();
  const recordings = page.getByRole('region',{name:'Recordings',exact:true});
  await expect(recordings.getByRole('button')).toHaveCount(48);
  await expect(page.getByRole('button',{name:'List view',exact:true})).toHaveAttribute('aria-pressed','true');
  expect(await recordings.evaluate(element=>element.scrollHeight > element.clientHeight)).toBe(true);
  await recordings.focus(); await recordings.press('End');
  await expect.poll(()=>recordings.evaluate(element=>element.scrollTop)).toBeGreaterThan(0);
  await recordings.getByRole('button',{name:/Recording 48.mp4/}).click();
  await expect(page.getByRole('heading',{name:'Recording 48.mp4',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Grid view',exact:true}).click();
  await expect(recordings.getByRole('button',{name:/Recording 48.mp4/})).toHaveAttribute('aria-pressed','true');
  expect(await recordings.evaluate(element=>element.scrollHeight > element.clientHeight)).toBe(true);
  await recordings.evaluate(element=>element.scrollTop=0);
  await page.screenshot({path:'test-results/library-grid.png',fullPage:true});
  await page.reload();
  await page.getByRole('button',{name:'Library',exact:true}).click();
  await page.getByRole('heading',{name:'Clips',exact:true}).waitFor();await page.getByRole('button',{name:'Videos',exact:true}).click();
  await expect(page.getByRole('button',{name:'Grid view',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path:'test-results/library-grid-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'List view',exact:true}).click();
  await expect(recordings.getByRole('button')).toHaveCount(48);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});


test("watch streams navigation is clear in browser preview and fits a narrow screen",async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:390,height:844});await page.goto('/');
  await page.getByRole('button',{name:'Watch streams',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Watch streams',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Add stream',exact:true})).toBeDisabled();
  await expect(page.getByText('Watch streams is available in the desktop app.',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path:'test-results/watch-streams-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Library',exact:true}).click();
  await page.getByRole('heading',{name:'Clips',exact:true}).waitFor();await page.getByRole('button',{name:'Videos',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Library',exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});


test("chat dashboard shows per-stream statistics, readable messages and explicit local signal labels",async({page})=>{
  await page.addInitScript(()=>{
    const sources=['riotgames','sodapoppin'].map((name,index)=>({id:`00000000-0000-4000-8000-00000000000${index}`,provider:'twitch',kind:'channel',identity:name,url:`https://www.twitch.tv/${name}`,suggested_name:name,name,enabled:true,added_at:new Date().toISOString()}));
    const detection=new Map();
    let sessions:any[]=[];const listeners:((value:any[])=>void)[]=[];
    const emit=()=>{for(const listener of listeners)listener([...sessions]);};
    Object.defineProperty(window,'shortsFactory',{value:{
      getLibrary:async()=>({ok:true,value:{videos:[],current_import:null}}),onLibraryChanged:()=>()=>{},onImportProgress:()=>()=>{},getUpdateStatus:async()=>null,onUpdateStatus:()=>()=>{},
      getWatchlist:async()=>({ok:true,value:sources}),getChatSessions:async()=>sessions,
      chatDetection:async(id:string,value?:any)=>{if(value)detection.set(id,value);return detection.get(id) ?? {sensitivity:"balanced",sustain_seconds:6,cooldown_seconds:45};},
      onChatChanged:(listener:(value:any[])=>void)=>{listeners.push(listener);return()=>{};},
      openStreamViewer:async()=>({ok:true,value:true}),resizeStreamViewer:async()=>{},closeStreamViewer:async()=>{},
      startChatAnalysis:async(id:string)=>{
        const source=sources.find(item=>item.id===id)!;const now=Date.now();
        sessions=[...sessions.filter(item=>item.source_id!==id),{source_id:id,channel:source.name,status:'connected',message:'Connected · read-only chat',received:source.name==='riotgames'?120:33,started_at:now-90000,connected_at:now-90000,last_message_at:now,reconnects:0,excited_moments:1,quiet_moments:0,
          reading:{state:'excited',score:85,reasons:['Several chatters are posting strong reactions.'],messages_per_minute:80,active_chatters:5,baseline_per_minute:25,reaction_percent:60,lull_mentions:0,filtered_messages:9},
          messages:[{id:'message-'+id,author:'Test viewer',author_id:'123',text:'<script>untrusted chat text</script>',at:now}],moments:[{id:'moment-'+id,at:now,state:'excited',reason:'Several chatters are posting strong reactions.'}]}];emit();return{ok:true,value:sessions};
      },stopChatAnalysis:async(id:string)=>{sessions=sessions.map(item=>item.source_id===id?{...item,status:'stopped',message:'Analysis stopped.',messages:[]}:item);emit();return{ok:true,value:sessions};},
    }});
  });
  await page.setViewportSize({width:1440,height:1000});await page.goto('/');await page.getByRole('button',{name:'Watch streams',exact:true}).click();
  await page.getByRole('article',{name:'riotgames',exact:true}).getByRole('button',{name:'Watch',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Excitement detected',exact:true})).toBeVisible();
  await expect(page.getByRole('region',{name:'Chat messages for riotgames'})).toContainText('<script>untrusted chat text</script>');
  const total=page.locator('.chat-metrics > div').filter({hasText:'Messages received'}).locator('strong');
  await expect(total).toHaveText('120');await expect(page.getByText('Reaction messages (15s)',{exact:true})).toBeVisible();
  await page.getByText('Detection settings · riotgames',{exact:true}).click();
  await page.getByLabel('Sensitivity',{exact:true}).selectOption('selective');
  await page.getByRole('button',{name:'Save detection settings',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Saved for this streamer.'})).toBeVisible();
  await page.getByLabel('Switch stream',{exact:true}).selectOption('00000000-0000-4000-8000-000000000001');
  await expect(page.getByLabel('Sensitivity',{exact:true})).toHaveValue('balanced');
  await expect(total).toHaveText('33');await expect(page.getByText('2 chats running',{exact:true})).toBeVisible();
  await page.screenshot({path:'test-results/chat-dashboard.png',fullPage:true});
  await page.getByRole('button',{name:'Stop clip detection',exact:true}).click();await expect(page.getByRole('heading',{name:'Analysis stopped',exact:true})).toBeVisible();
});
