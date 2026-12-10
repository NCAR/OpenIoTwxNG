#!/usr/bin/env node
/**
 * Publish the app to NCAR's registry for CIRRUS by building it ON THE CLUSTER, so nothing is built on your computer
 * (no Docker Desktop). Same result as `npm run release:cirrus`: the image hub.k8s.ucar.edu/openiotwx/openiotwxng:<tag> exists
 * and the CIRRUS overlay uses the tag.
 *
 *   npm run release:cluster -- --robot C:\Users\you\harbor-robot.txt
 *
 * Needs: the VPN and kubectl access to the openiotwx namespace (KUBECONFIG, context mlc1), and the code already pushed to
 * NCAR/OpenIoTwxNG main (the cluster builds from there; this refuses when main is not the code you have committed).
 * The robot file is a Harbor robot account for the project "openiotwx" (push + pull): line 1 its full name, line 2 its secret.
 * It is read once, kept in a Kubernetes Secret named harbor-push in the namespace (so later releases need no file) and is
 * never printed.
 *
 * What runs: a one-off Job. An init container clones the repository at the exact commit, then Kaniko (a build tool that
 * needs no Docker daemon) builds the Dockerfile and pushes the image. The Job is deleted when it has finished.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { APP_PATHS, IMAGE, REGISTRY, appTag, withTag } from "./release-cirrus.mjs";

const NS = "openiotwx";
const SECRET = "harbor-push";
const REPO = "https://github.com/NCAR/OpenIoTwxNG.git";

/** The Job that clones the code at `commit` and builds and pushes `image`. */
export function buildJob({ name, commit, image }) {
  return {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: { name, namespace: NS, labels: { "app.kubernetes.io/name": "openiotwx-image-build" } },
    spec: {
      backoffLimit: 0,
      ttlSecondsAfterFinished: 3600,
      activeDeadlineSeconds: 1800,
      template: {
        spec: {
          restartPolicy: "Never",
          initContainers: [
            {
              name: "clone",
              image: "docker.io/alpine/git:latest",
              command: ["sh", "-c", `git clone --quiet ${REPO} /workspace && cd /workspace && git checkout --quiet ${commit}`],
              volumeMounts: [{ name: "workspace", mountPath: "/workspace" }],
            },
          ],
          containers: [
            {
              name: "build",
              image: "gcr.io/kaniko-project/executor:v1.24.0",
              args: ["--context=dir:///workspace", "--dockerfile=Dockerfile", `--destination=${image}`, "--cache=false", "--snapshot-mode=redo", `--registry-certificate=${REGISTRY}=/registry-ca/ca.crt`],
              resources: { requests: { cpu: "1", memory: "2Gi" }, limits: { memory: "6Gi" } },
              volumeMounts: [
                { name: "workspace", mountPath: "/workspace" },
                { name: "push", mountPath: "/kaniko/.docker" },
                { name: "registry-ca", mountPath: "/registry-ca" },
              ],
            },
          ],
          volumes: [
            { name: "workspace", emptyDir: {} },
            { name: "push", secret: { secretName: SECRET, items: [{ key: ".dockerconfigjson", path: "config.json" }] } },
            { name: "registry-ca", configMap: { name: "registry-ca" } },
          ],
        },
      },
    },
  };
}

/**
 * The registry's issuing certificate authority (SSL.com OV TLS Issuing RSA CA 1, public, valid to 2032), kept in scripts/registry-ca.pem.
 * The build image's own list of authorities is old and does not trust the registry's certificate (issued 2026-12-10), so the job is told to
 * trust this one certificate for this one registry. Checking stays on.
 */
export function registryCaMap(pem) {
  return { apiVersion: "v1", kind: "ConfigMap", metadata: { name: "registry-ca", namespace: NS }, data: { "ca.crt": pem } };
}

/** The Kubernetes Secret holding the registry login, from the robot file's two lines. */
export function pushSecret(robotText) {
  const [user, secret] = robotText.split(/\r?\n/).map((l) => l.trim());
  if (!user || !secret) throw new Error("The robot file needs two lines: the robot's full name, then its secret.");
  const auth = Buffer.from(`${user}:${secret}`).toString("base64");
  const config = JSON.stringify({ auths: { [REGISTRY]: { auth } } });
  return {
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name: SECRET, namespace: NS },
    type: "kubernetes.io/dockerconfigjson",
    data: { ".dockerconfigjson": Buffer.from(config).toString("base64") },
  };
}

const sh = (cmd, args, input) => spawnSync(cmd, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
const kube = (args, input) => sh("kubectl", ["--context", "mlc1", "-n", NS, ...args], input);

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  process.chdir(root);
  const fail = (m) => {
    console.error(`\nStopped: ${m}`);
    process.exit(1);
  };
  const robotAt = process.argv.indexOf("--robot");
  const robotFile = robotAt > 0 ? process.argv[robotAt + 1] : null;
  const overlay = "deploy/k8s/overlays/cirrus/kustomization.yaml";

  const present = APP_PATHS.filter((p) => sh("git", ["ls-files", p]).stdout.trim());
  const dirty = sh("git", ["status", "--porcelain", "--", ...present]).stdout.trim();
  if (dirty) fail(`these application files have changes that are not committed:\n${dirty}`);
  const tag = appTag(present.map((p) => sh("git", ["rev-parse", `HEAD:${p}`]).stdout.trim()));
  const image = `${IMAGE}:${tag}`;
  const current = withTag(readFileSync(overlay, "utf8"), tag);
  console.log(`Application code -> tag ${tag}\nImage: ${image}\nOverlay now uses: ${current.before}`);
  if (current.before === tag) return console.log("\nThe overlay already uses this tag: nothing new to release.");

  // The cluster builds what is on GitHub, so it must be this code.
  sh("git", ["fetch", "-q", "ncar", "main"]);
  const remote = sh("git", ["rev-parse", "ncar/main"]).stdout.trim();
  const mine = sh("git", ["rev-parse", "HEAD^{tree}"]).stdout.trim();
  if (sh("git", ["rev-parse", "ncar/main^{tree}"]).stdout.trim() !== mine) fail("NCAR/OpenIoTwxNG main is not the code you have committed. Push first, then run this again.");

  if (kube(["get", "deploy"]).status !== 0) fail("kubectl cannot reach the cluster. Connect to the VPN (and check KUBECONFIG).");
  if (robotFile) {
    if (!existsSync(robotFile)) fail(`no such file: ${robotFile}`);
    const r = kube(["apply", "-f", "-"], JSON.stringify(pushSecret(readFileSync(robotFile, "utf8"))));
    if (r.status !== 0) fail(`could not store the registry login: ${r.stderr.split("\n")[0]}`);
    console.log("Stored the registry login in the cluster (secret harbor-push).");
  } else if (kube(["get", "secret", SECRET]).status !== 0) {
    fail("no registry login in the cluster yet. Run again with --robot <file> (see the top of this script).");
  }

  const ca = kube(["apply", "-f", "-"], JSON.stringify(registryCaMap(readFileSync(join(root, "scripts", "registry-ca.pem"), "utf8"))));
  if (ca.status !== 0) fail(`could not store the registry certificate authority: ${ca.stderr.split("\n")[0]}`);

  const name = `image-build-${tag}`;
  kube(["delete", "job", name, "--ignore-not-found"]);
  const made = kube(["apply", "-f", "-"], JSON.stringify(buildJob({ name, commit: remote, image })));
  if (made.status !== 0) fail(`could not start the build: ${made.stderr.split("\n")[0]}`);
  console.log(`Build started on the cluster (job ${name}). This takes several minutes...`);

  const deadline = Date.now() + 30 * 60 * 1000;
  let state = "";
  while (Date.now() < deadline) {
    const r = kube(["get", "job", name, "-o", "jsonpath={.status.succeeded}/{.status.failed}"]);
    state = r.stdout.trim();
    if (state.startsWith("1/")) break;
    if (state.endsWith("/1")) break;
    spawnSync("node", ["-e", "setTimeout(()=>{},15000)"]);
  }
  if (!state.startsWith("1/")) {
    const logs = kube(["logs", `job/${name}`, "--all-containers", "--tail=25"]);
    fail(`the build did not succeed (${state || "timed out"}). Last lines:\n${logs.stdout}${logs.stderr}`);
  }
  writeFileSync(overlay, current.text);
  console.log(`\nDone: ${image} is in the registry and ${overlay} now uses tag ${tag} (it was ${current.before}).\nNext: commit that line and push it to NCAR main and cirrus. Argo CD rolls it out. Then check the scan in Harbor.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
