/** Where the project keeps its files. Everything lives under one STATE_DIR so the pieces find each other without a database. */
import { join } from "node:path";

export const jobShort = (jobId) => jobId.replace(/-/g, "").slice(0, 12);
export const unitName = (jobId, index) => `oiw_${jobShort(jobId)}_${String(index).padStart(3, "0")}`;

export const paths = (stateDir) => ({
  jobDir: (jobId) => join(stateDir, "jobs", jobId),
  jobFile: (jobId) => join(stateDir, "jobs", jobId, "job.json"),
  manifest: (jobId) => join(stateDir, "jobs", jobId, "manifest.json"),
  bridgeFile: (jobId) => join(stateDir, "jobs", jobId, "bridge.json"),
  resultDir: (jobId, unit) => join(stateDir, "jobs", jobId, "results", unit),
  unitIndex: (unit) => join(stateDir, "units", `${unit}.json`),
  inputDir: (unit) => join(stateDir, "inputs", unit),
  workDir: (unit, replica) => join(stateDir, "work", unit, `r${replica}`),
  publishDir: (publishRoot, jobId) => join(publishRoot, jobId),
});
