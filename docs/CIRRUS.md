# Running OpenIoTwx on Kubernetes (NCAR CIRRUS)

This is the hand-off for putting the site on a Kubernetes cluster that deploys from git with Argo CD, the way CIRRUS does. The security rules the server enforces are in [DEPLOY.md](DEPLOY.md); this page is about the cluster.

Everything was rehearsed from scratch on a local Kubernetes (`node deploy/k8s/rehearse.mjs`): the image builds, the pods start under strict security settings, migrations run, the security test passes, readings survive pods being killed and restarted under live uploads, and the backup job writes a readable dump. It has **not** been run on CIRRUS itself: that needs the access and answers listed under "What we assumed".

## How a change reaches the cluster

```
git push to main ──► GitHub Actions: typecheck, tests, build, check the Kubernetes files,
                     build the image, scan it, publish it as  <registry>/openiotwxng:<commit>
                 ──► someone (or a bot) sets newTag to that commit in the overlay  (a commit)
                 ──► Argo CD notices the commit  ──► runs the migration job (PreSync)
                                                 ──► rolls the Deployment out, one pod at a time
```

The cluster pulls from git (Argo CD), and nothing pushes into the cluster. Changes are made in git, never with `kubectl apply` by hand.

## What is where

| Path | What it is |
| --- | --- |
| `Dockerfile` | One image for the web app, the API and the station upload endpoint. Runs as the non-root `node` user. |
| `deploy/k8s/base/` | Deployment, Service, migration Job, PodDisruptionBudget, ServiceAccount. |
| `deploy/k8s/components/` | Optional pieces: `ingress`, `postgres` (a bundled database), `backup` (nightly dump), `networkpolicy`. |
| `deploy/k8s/overlays/example/` | The starting point for a real cluster. Copy it and change every `CHANGE-ME`. |
| `deploy/k8s/overlays/cirrus/` | The CIRRUS deployment (what Argo CD watches). |
| `deploy/k8s/overlays/rehearsal/` | The local rehearsal. |
| `deploy/k8s/secret.example.yaml` | The Secret the app reads (a template; real values never go in git). |
| `deploy/argocd/application.example.yaml` | An Argo CD Application pointing at an overlay. |
| `deploy/argocd/application.cirrus.yaml` | The Application for CIRRUS, to hand to the CIRRUS team. |
| `.github/workflows/ci.yml` | The checks and the image build. |
| `scripts/check-manifests.mjs` | Fails the build if the Kubernetes files weaken (root user, writable filesystem, floating image tag, a Secret in git, ...). |
| `deploy/k8s/rehearse.mjs` | The full local rehearsal. |

The Kubernetes files use Kustomize (built into `kubectl`, and native to Argo CD), so no other tool is needed. If the platform team prefers a Helm chart, the same files convert directly.

## What the CIRRUS team told us (November 2026)

These answers are from the CIRRUS team and from the mesonet application they already run (`NCAR/mesonet-siparcs25`, branch `cirrus`, folder `cloud/helm/`). `deploy/k8s/overlays/cirrus/` is built from them.

| Topic | Answer | Where it is in the files |
| --- | --- | --- |
| Where the files live | Argo CD can watch any git repository and branch. We use branch `cirrus` of this repository, folder `deploy/k8s/overlays/cirrus`. The CIRRUS team adds the repository and branch on their side. | `deploy/argocd/application.cirrus.yaml` |
| Namespace | Our own: `openiotwx` (added next to `mesonet`). | overlay `namespace:` |
| Public address | The app can be public with no VPN. Names can only be under `k8s.ucar.edu`: `openiotwx.k8s.ucar.edu`. Another name under `ucar.edu` needs an IT ticket for an alias. | overlay ingress patch, `BETTER_AUTH_URL` |
| HTTPS certificates | Automatic, by an annotation on the Ingress (`cert-manager.io/cluster-issuer: incommon`). The class is Traefik: `traefik-external` (public) or `traefik-internal` (UCAR network or VPN), as in NCAR/cirrus-examples. We use `traefik-external`. | overlay ingress patch |
| Image registry | The CIRRUS registry, `hub.k8s.ucar.edu`, project `openiotwx` (we are an admin of it). | overlay `images:` |
| Image builds | GitHub Actions is switched off for the NCAR organisation. A ticket to ithelp asks to allow `OpenIoTwxNG` (contact: Joel Daves), or CIRRUS-hosted runners can be used. Until then an image is built and pushed by hand (below). | `.github/workflows/ci.yml` |
| Database | The mesonet Postgres could be shared; we chose our own dedicated one, so we never touch their data. | `components/postgres` |
| Secrets | Not typed into the cluster. They come from the vault (OpenBao, `bao.k8s.ucar.edu`, sign in with OIDC) through an `ExternalSecret`, as mesonet does with `iotwx/cirrus`. We ask for our own path (for example `openiotwx/cirrus`) and a read-only SecretStore in our namespace. | `components/externalsecret` |
| Sign-in for people | Their preference is Entra ID (OIDC). Not built; administrators use `scripts/make-admin.mjs`. | later |
| Review before going live | Nothing specific. Names and the URL must not clash with mesonet. A failed first deployment breaks nothing and tells them what went wrong. | all names start with `openiotwx` |

**Order matters.** A dedicated database means the passwords, the database and the migration are all part of this deployment. So the overlay runs them in order (Argo CD "sync waves"): passwords (-2), database (-1), migration (5), then the app (10). `scripts/check-manifests.mjs` checks this order.

### Still to confirm

- The ingress class name. In their example it is `traefik-<visibility>`; check with `kubectl get ingressclass`.
- The SecretStore name and our vault path (`CHANGE-ME` in `components/externalsecret/externalsecret.yaml`).
- The Argo CD project name, and read access for Argo CD to this private repository (`application.cirrus.yaml`).
- Whether the registry project is public, or the namespace needs a pull secret.
- Whether `ollama-server` may be used by the chat.

### Publish an image by hand (until Actions is allowed)

One command does it. Commit the change to the application first (a change to `src/`, `migrations/`, `scripts/`, `public/`, the package files or
the Dockerfile; changes to manifests or docs need no new image), sign in to the registry once, then run:

```
docker login hub.k8s.ucar.edu -u <your-ucar-email>      # the password is the "CLI secret" from your Harbor profile
npm run release:cirrus -- --dry-run                      # optional: builds the image, pushes nothing, changes nothing
npm run release:cirrus
```

`scripts/release-cirrus.mjs` takes the tag from a hash of the application code (the same code always gets the same tag, and there is
nothing to release if the overlay already uses it), builds the image, pushes it, and writes the tag into `newTag` of
`deploy/k8s/overlays/cirrus/kustomization.yaml`. It never commits or pushes to git. Commit that one-line change and push it to `main` and
`cirrus`; Argo CD rolls out the new pods. Then open the new tag in Harbor (project `openiotwx`) and check that its vulnerability scan is
clean. Never use `latest`.

By hand, the same steps are `docker build -t hub.k8s.ucar.edu/openiotwx/openiotwxng:<tag> .`, `docker push` of that tag, and the tag in `newTag`.

## First deployment, step by step

1. **Image.** Merge to `main`; CI publishes `<registry>/openiotwxng:<commit>`. If the registry is private, the namespace needs a pull secret.
2. **Overlay.** Copy `deploy/k8s/overlays/example` and set: the namespace, the image name and the commit tag, `BETTER_AUTH_URL` (the public https address), and the ingress host and class.
3. **Secret.** Create `openiotwx` in the namespace with `DATABASE_URL` and `BETTER_AUTH_SECRET` (`openssl rand -base64 48`). Tokens (`HUB_TOKEN`, `INGEST_BRIDGE_TOKEN`, `GDEX_RELEASE_TOKEN`, 24+ characters) and `SMTP_URL` are optional. See `deploy/k8s/secret.example.yaml`.
4. **Database.** Either point `DATABASE_URL` at a shared Postgres (a UTF-8 database and a user for the app), or add the `postgres` component and create the Secret `openiotwx-db` with `POSTGRES_PASSWORD`.
5. **Argo CD.** Create the Application (`deploy/argocd/application.example.yaml`) pointing at the overlay. It runs the migration job, then the Deployment.
6. **Check.** `kubectl -n <ns> get pods` shows the app ready, and `https://<host>/api/health` answers `{"ok":true,...}`. A misconfigured server answers 503 and logs why.
7. **First administrator.** Open the site and sign up with your email. Then:
   ```
   kubectl -n <ns> exec deploy/openiotwx -- node scripts/make-admin.mjs you@ucar.edu superadmin
   ```
   Sign in again, open **My system** and **turn on two-step sign-in** (an authenticator app): an administrator counts as an ordinary account until it is on, so the Admin panel appears only afterwards ([TWO-FACTOR.md](TWO-FACTOR.md)). (Without `kubectl exec`, run the same SQL in a database console: `update profiles set role = 'superadmin' where lower(email) = lower('you@ucar.edu');`.)

## Day to day

- **Update:** merge to `main`, then change `newTag` in the overlay to the new commit. Argo CD does the rest. A rolling update keeps every pod's replacement ready before the old one stops, and a stopping pod flushes the readings it holds in memory first.
- **Roll back:** revert the `newTag` commit (or use Argo CD's rollback). Migrations only add; a rollback of the code does not undo them.
- **Logs:** `kubectl -n <ns> logs deploy/openiotwx`. A configuration problem is named in the log (`Unsafe production configuration ...`).
- **Scale:** change `replicas` in a patch. Readings are written in batches, so each pod holds a small buffer; sign-in limits are per pod.
- **Backups:** two layers, because a dump kept on the same cluster does not protect against losing the cluster.
  1. *Nightly, inside the cluster.* The `backup` component (on in the CIRRUS overlay) runs a CronJob at 03:17 UTC that writes
     `openiotwx-<time>.dump` to its own 5 Gi `ceph-kubepv` volume (`openiotwx-backups`), reads each dump back once before keeping it, and
     keeps 14 days. Check it: `kubectl -n openiotwx get cronjob,job`, and to run one now
     `kubectl -n openiotwx create job --from=cronjob/openiotwx-backup backup-now` (delete that Job afterwards).
  2. *A copy on your own computer.* `npm run backup:pull` (VPN on, kubectl signed in) streams a fresh dump out of the database pod into
     `~/openiotwx-backups/`, outside the repository, and proves it can be read back. Do this regularly, for example weekly and before any
     risky change. The files hold user emails and station data: keep them private and never commit them.

  With TimescaleDB, `pg_dump` prints warnings about "circular foreign-key constraints" on its internal `hypertable` and `chunk` tables;
  that is expected. **Restore into a scratch database first, never straight over the live one.** Tested on CIRRUS (2026-12-03: same tables,
  migrations, hypertable and account after the restore):

  ```
  kubectl -n openiotwx exec openiotwx-db-0 -- createdb -U iotwx restore_test
  kubectl -n openiotwx exec openiotwx-db-0 -- psql -U iotwx -d restore_test -c "create extension if not exists timescaledb; select timescaledb_pre_restore()"
  kubectl -n openiotwx exec -i openiotwx-db-0 -- pg_restore -U iotwx -d restore_test --no-owner < openiotwx-<time>.dump
  kubectl -n openiotwx exec openiotwx-db-0 -- psql -U iotwx -d restore_test -c "select timescaledb_post_restore()"
  ```

  Compare it with the live database, then `dropdb -U iotwx restore_test`. To really recover, restore the same way into a fresh database
  and point the app at it, or ask for help: it needs the app scaled down while the data is replaced.
- **Rotate the session secret:** change `BETTER_AUTH_SECRET`. Everyone is signed out, and CHORDS portal keys saved by users stop decrypting (they are encrypted with a key derived from it).

## What we assumed (change these when the answers are known)

Each assumption is one setting. Nothing here is hard-wired. (The registry, Argo CD, hostname and class, namespace, database and secrets rows were written before the CIRRUS team answered; the section above, "What the CIRRUS team told us", replaces them.)

| We assumed | Because we did not know | Where to change it |
| --- | --- | --- |
| Images live at `ghcr.io/ncar/openiotwxng` | which registry the cluster pulls from | overlay `images:` and the repository variable `IMAGE_REPO` |
| Our manifests are applied by an Argo CD Application that points at this repository | whether it must instead go through `cisl-cloud-charts` | `deploy/argocd/application.example.yaml` (or copy the overlay into their repository) |
| The site is reachable from the public internet over https | stations and Pi gateways upload from the field | the `ingress` component; if it is VPN-only, uploads from the field cannot work |
| Hostname `openiotwx.example.org`, ingress class `nginx` | the real hostname, class and certificate setup | overlay patch on the Ingress, and `BETTER_AUTH_URL` |
| A UTF-8 Postgres 14+ is available through `DATABASE_URL` | whether `postgres-0` can host our database, and backups | the Secret; or the `postgres` component |
| TimescaleDB is optional | whether the shared Postgres has it | nothing (without it readings are an ordinary table) |
| Secrets are created outside git | which mechanism the cluster uses (sealed-secrets, external-secrets, ...) | whatever creates `openiotwx` |
| Namespace `openiotwx`, 2 replicas, 200m to 1 CPU and 384Mi to 1Gi per pod | quotas | `base/deployment.yaml` or a patch |
| Pods may run as uid 1000 with a read-only filesystem | the namespace's pod security level | `base/deployment.yaml` (it is already the strictest common setting) |
| Sign-in is the site's own email and password | whether UCAR single sign-on should be used | not built; a later change |
| The chat's language model is off | whether the cluster's `ollama-server` may be used | overlay: `CHAT_LLM_ENDPOINT`, `CHAT_LLM_MODEL` |
| Forecasts: the built-in stand-in only | whether the CREDIT results in the cluster can be read | later |
| MQTT is not used | a public TCP port, a certificate for it, and the firewall (the mesonet broker is internal-only and anonymous, so it cannot serve stations outside NCAR) | our own TLS broker is built and tested but not switched on: `docs/MQTT.md`, `deploy/k8s/components/mqtt` |

## Not covered yet

- Email verification and password reset (they need an outgoing mail server).
- Single sign-on for administrators.
- Metrics and alerting. The pods log to standard output and answer `/api/health`; wire those into the cluster's monitoring.

## Secrets and the first deployment

**Secrets come from the vault.** The CIRRUS team created the vault path `kv/openiotwx/` and the SecretStore `openiotwx-ro` in our
namespace (Kubernetes auth, so there is no token to keep; Argo CD manages that store, and we must never apply our own).
The vault entry `kv/openiotwx/cirrus` holds two values, `POSTGRES_PASSWORD` and `BETTER_AUTH_SECRET`, and the two ExternalSecrets in
`deploy/k8s/components/externalsecret/` build the Secrets `openiotwx` and `openiotwx-db` from it. Put the values in the vault
BEFORE Argo CD syncs the overlay, or the ExternalSecrets stay in error and the later steps wait.

**The first deployment was done by hand** (kubectl, hand-made Secrets), before the vault and Argo CD were ready. To repeat that on
another cluster:

1. Sign in: `KUBECONFIG` pointing at the cluster's config, kubelogin on the PATH, VPN on.
2. Create the two Secrets with the same database password in both: `openiotwx-db` holds `POSTGRES_PASSWORD`; `openiotwx` holds
   `BETTER_AUTH_SECRET` and `DATABASE_URL` (`postgres://iotwx:<password>@openiotwx-db:5432/iotwx`).
3. Test with `kubectl apply -k deploy/k8s/overlays/cirrus --dry-run=server`, then apply it. The overlay includes the two
   ExternalSecrets: either create the vault entry first, or leave them out of a hand-made run.
4. Watch `kubectl -n openiotwx get pods` and `kubectl -n openiotwx logs job/openiotwx-migrate`.
5. First administrator, after that person has signed up:
   `kubectl -n openiotwx exec deploy/openiotwx -- node scripts/make-admin.mjs person@example.org superadmin`. They then sign in and turn on two-step sign-in before the role counts ([TWO-FACTOR.md](TWO-FACTOR.md); locked out: `scripts/reset-2fa.mjs`).

Lessons from the first run on CIRRUS:

- **Image names must be complete.** The nodes refuse short names such as `timescale/timescaledb` ("short name mode is enforcing")
  and the pod stays in `ImageInspectError`. Use `docker.io/timescale/timescaledb:...`.
- **A StatefulSet pod that never became ready is not replaced by an update.** After fixing the template, delete that pod.
- **The migration Job gives up after its retries.** If the database was late, delete the Job and apply again.
- **Storage:** `ceph-kubepv` (block storage, one pod at a time). A StatefulSet cannot change the class later.
- **Volume sizes (live, mlc1, 2026-12-03):** the database volume `data-openiotwx-db-0` was **enlarged by hand from 10 Gi to 50 Gi** and the backup
  volume `openiotwx-backups` is 5 Gi. The manifests still say 10 Gi for the database on purpose: the size in a StatefulSet's volume template is
  fixed once created and Kubernetes refuses to change it, so editing it would only break an Argo CD sync. Only a fresh install gets the template
  size; the running volume ignores it. The storage class allows growing (never shrinking), and the account may do it in its own namespace
  (it takes effect within a minute, no restart). Write the commands in a file, because PowerShell mangles the quotes in inline JSON:

  ```
  '{"spec":{"resources":{"requests":{"storage":"50Gi"}}}}' | Set-Content -Encoding ascii "$env:TEMP\pvc-patch.json"
  kubectl --context mlc1 -n openiotwx patch pvc data-openiotwx-db-0 --type merge --patch-file "$env:TEMP\pvc-patch.json"
  ```

  Check usage with `kubectl --context mlc1 -n openiotwx exec openiotwx-db-0 -- df -h /var/lib/postgresql/data`. There is no alert yet when a volume
  fills up, so look now and then; enlarge the backup volume the same way once the database passes a few GB.
- **The hostname needs a DNS record** pointing at the Traefik address that `kubectl -n openiotwx get ingress` shows. The certificate is
  issued without it, but nobody can reach the site by name until the record exists.
- **Passwords are only in the cluster.** If the Secret `openiotwx-db` is deleted, the password of the existing database is lost;
  keep a copy.
