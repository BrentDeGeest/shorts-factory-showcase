import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

type Encryption = {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
};
export const UPDATE_OWNER = "BrentDeGeest";
export const UPDATE_REPOSITORY = "shorts-factory";
export const TOKEN_HELP_URL =
  "https://github.com/settings/personal-access-tokens/new?name=Shorts+Factory+private+updates&description=Read+private+Shorts+Factory+releases&target_name=BrentDeGeest&expires_in=366&contents=read";

export class UpdateAccess {
  private file: string;
  constructor(
    private directory: string,
    private encryption: Encryption,
  ) {
    this.file = path.join(directory, "private-update-access.bin");
  }
  async load() {
    try {
      if (!this.encryption.isEncryptionAvailable()) return null;
      return this.encryption.decryptString(await readFile(this.file));
    } catch {
      return null;
    }
  }
  async save(token: string) {
    if (!this.encryption.isEncryptionAvailable())
      throw new Error("Secure storage is unavailable.");
    const encrypted = this.encryption.encryptString(token);
    await mkdir(this.directory, { recursive: true });
    const temporary = this.file + ".new";
    await writeFile(temporary, encrypted, { mode: 0o600 });
    await rename(temporary, this.file);
  }
  async remove() {
    await Promise.all([
      rm(this.file, { force: true }),
      rm(this.file + ".new", { force: true }),
    ]);
  }
}

export async function verifyPrivateAccess(
  token: unknown,
  request: typeof fetch = fetch,
): Promise<string> {
  if (
    typeof token !== "string" ||
    !/^(github_pat_|ghp_)[A-Za-z0-9_]{20,240}$/.test(token.trim())
  )
    throw new Error("Use a GitHub read-only access token.");
  const value = token.trim();
  const response = await request(
    `https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPOSITORY}/releases/latest`,
    {
      headers: {
        Authorization: `Bearer ${value}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    },
  );
  if (!response.ok)
    throw new Error("Private release access could not be verified.");
  return value;
}
