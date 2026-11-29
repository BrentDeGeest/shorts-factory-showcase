import { readFileSync } from "node:fs";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";

const ajv = new Ajv({ allErrors: true, strict: true });
// CommonJS interoperability differs between TypeScript's NodeNext and package exports.
const formats = addFormats as unknown as (instance: Ajv) => void;
formats(ajv);
const schema = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../schemas/${name}.json`, import.meta.url), "utf8"),
  );

export const validateJob = ajv.compile(schema("job-v1"));
export const validateError = ajv.compile(schema("error-v1"));

export type SystemStatus = {
  stage: "skeleton";
  processing: "not_implemented";
  publishing: "disabled";
  cloud: "disabled";
  database: "not_configured" | "ready" | "unavailable" | "migration_required";
};
