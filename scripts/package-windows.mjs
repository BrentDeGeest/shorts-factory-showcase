import {
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import * as ResEdit from "resedit";

if (process.platform !== "win32" || process.arch !== "x64")
  throw new Error("This portable build targets Windows x64.");
const root = process.cwd();
const manifest = JSON.parse(
  await readFile(path.join(root, "package.json"), "utf8"),
);
const outputRoot = path.resolve(root, ".desktop-build");
const destination = path.join(outputRoot, "Shorts Factory");
// Only delete our fixed, generated package destination, never an argument-derived path.
if (
  !destination.startsWith(root + path.sep) ||
  path.dirname(destination) !== outputRoot
)
  throw new Error("Invalid build destination.");
await rm(destination, { recursive: true, force: true });
const electron = path.join(root, "node_modules/electron/dist");
await cp(electron, destination, { recursive: true });
await rename(
  path.join(destination, "electron.exe"),
  path.join(destination, "Shorts Factory.exe"),
);
// The copied electron.exe still carries Electron's icon and name. Replace them inside the
// executable itself (free, local; no signing service), so Explorer, the taskbar and the
// shortcuts the installer creates all show the MyChannel play button.
{
  const file = path.join(destination, "Shorts Factory.exe");
  const executable = ResEdit.NtExecutable.from(await readFile(file), {
    ignoreCert: true,
  });
  const resources = ResEdit.NtExecutableResource.from(executable);
  const icon = ResEdit.Data.IconFile.from(
    await readFile(path.join(root, "branding/app.ico")),
  );
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
  if (!groups.length) throw new Error("The executable has no icon to replace.");
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    groups[0].id,
    groups[0].lang,
    icon.icons.map((item) => item.data),
  );
  const [version] = ResEdit.Resource.VersionInfo.fromEntries(resources.entries);
  if (version) {
    const [major, minor, patch] = manifest.version.split(".").map(Number);
    version.setFileVersion(major, minor, patch, 0, 1033);
    version.setProductVersion(major, minor, patch, 0, 1033);
    version.setStringValues(
      { lang: 1033, codepage: 1200 },
      {
        FileDescription: "Shorts Factory",
        ProductName: "Shorts Factory",
        InternalName: "Shorts Factory",
        OriginalFilename: "Shorts Factory.exe",
      },
    );
    version.outputToResourceEntries(resources.entries);
  }
  resources.outputResource(executable);
  await writeFile(file, Buffer.from(executable.generate()));
  // Read it back: the packaged executable must now carry exactly our icon images.
  const written = ResEdit.NtExecutableResource.from(
    ResEdit.NtExecutable.from(await readFile(file)),
  );
  const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(written.entries);
  const sizes = group.icons.map((item) => item.width || 256).sort((a, b) => a - b);
  const wanted = icon.icons.map((item) => item.width || 256).sort((a, b) => a - b);
  if (sizes.join() !== wanted.join())
    throw new Error("The app icon was not written into the executable.");
}
await rm(path.join(destination, "resources/default_app.asar"), { force: true });
const application = path.join(destination, "resources/app");
await mkdir(application, { recursive: true });
await writeFile(
  path.join(application, "package.json"),
  JSON.stringify({
    name: "shorts-factory",
    productName: "Shorts Factory",
    version: manifest.version,
    main: "desktop/main.runtime.cjs",
    type: "module",
  }),
);
for (const file of [
  "main.runtime.cjs",
  "media-worker.runtime.cjs",
  "preload.cjs",
  "capture-setup.py",
  "writer-setup.py",
  "twitch-game.py",
  "twitch-top.py",
  "chat-setup.py",
  "scan-frames.ps1",
  "find-faces.ps1",
  "speech-plus-setup.py",
  "music-setup.py",
  "music-separate.py",
  "loading.html",
  "loading.js",
  "loading.css",
]) {
  await mkdir(path.join(application, "desktop"), { recursive: true });
  await cp(
    path.join(root, "desktop", file),
    path.join(application, "desktop", file),
  );
}
await mkdir(path.join(application, "branding"), { recursive: true });
await cp(
  path.join(root, "branding/app.png"),
  path.join(application, "branding/app.png"),
);
await cp(
  path.join(root, "branding/profile-badge.png"),
  path.join(application, "branding/profile-badge.png"),
);
// Open-licence caption fonts with their licence files.
await cp(path.join(root, "branding/fonts"), path.join(application, "branding/fonts"), { recursive: true });
await mkdir(path.join(application, "services/api/src"), { recursive: true });
await cp(
  path.join(root, "services/api/src/server.runtime.mjs"),
  path.join(application, "services/api/src/server.runtime.mjs"),
);
await cp(
  path.join(root, "apps/web/dist"),
  path.join(application, "apps/web/dist"),
  { recursive: true },
);
await cp(path.join(root,".vendor/youtube"),path.join(application,"vendor/youtube"),{recursive:true});
const copied = new Set();
async function copyDependency(name, from = root, optional = false) {
  const require = createRequire(path.join(from, "package.json"));
  let directory;
  try {
    try {
      directory = path.dirname(require.resolve(name + "/package.json"));
    } catch {
      directory = path.dirname(require.resolve(name));
      while (directory !== path.dirname(directory)) {
        try {
          if (
            JSON.parse(
              await readFile(path.join(directory, "package.json"), "utf8"),
            ).name === name
          )
            break;
        } catch {}
        directory = path.dirname(directory);
      }
    }
  } catch (error) {
    if (optional) return;
    throw error;
  }
  if (copied.has(directory)) return;
  const relative = path.relative(root, directory);
  if (
    !relative.startsWith("node_modules" + path.sep) ||
    relative.includes("..")
  )
    throw new Error("Dependency outside the controlled build tree.");
  copied.add(directory);
  await cp(directory, path.join(application, relative), { recursive: true });
  const manifest = JSON.parse(
    await readFile(path.join(directory, "package.json"), "utf8"),
  );
  for (const dependency of Object.keys(manifest.dependencies ?? {}))
    await copyDependency(dependency, directory);
  for (const dependency of Object.keys(manifest.optionalDependencies ?? {}))
    await copyDependency(dependency, directory, true);
}
for (const name of [
  "fastify",
  "@fastify/static",
  "pg",
  "electron-updater",
  "mediainfo.js",
])
  await copyDependency(name);
await writeFile(
  path.join(destination, "resources/app-update.yml"),
  "provider: github\nowner: BrentDeGeest\nrepo: shorts-factory\nprivate: true\nupdaterCacheDirName: shorts-factory-updater\n",
);
await writeFile(
  path.join(destination, "START HERE.txt"),
  "SHORTS FACTORY — WINDOWS PREVIEW\r\n\r\nDouble-click Shorts Factory.exe. No terminal, Node install, account or paid service is required.\r\nKeep this folder together; the executable needs its companion files. Closing the window stops the local engine.\r\n\r\nUse Feedback, describe what should change and where, then Copy for chat. A local backup is saved automatically. Nothing is sent automatically.\r\nThis preview is unsigned; Windows may show an unknown-publisher prompt. No administrator access is needed.\r\n\r\nImport, preview, Twitch chat analysis and optional local event capture/trim export are available. Vertical editing and publishing are still planned.\r\n",
);
console.log(
  "Portable Windows folder created at .desktop-build/Shorts Factory.",
);
