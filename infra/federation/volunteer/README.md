# Lend your computer to a community forecast

Some communities run a small forecast project on top of OpenIoTwx. People like you lend their computer's **spare time**, and together
the computers make regional weather forecasts that no single laptop could make quickly. This page is for the person lending a
computer (a "volunteer").

## What happens on your computer

- A free program called **BOINC** asks the project for a small piece of work (about 30 minutes on a laptop).
- It runs the piece inside a locked box (a **Podman container**) that **cannot use the internet** and **cannot touch your files**.
- It sends the answer back. Two volunteers do every piece, and the project only trusts an answer when they agree.
- Your computer only works when you are not using it. You choose how much in BOINC's settings.
- It never sees anyone's personal information. A piece of work holds only a map box, a date and a number of forecast variations.
- The forecasts are made by a model that was already trained elsewhere. Your computer only **runs** it. It does not train or change it.

## Set it up (Linux: Debian, Ubuntu, Fedora)

1. Get the project's web address and **your account key** from the project's website. Treat the key like a password.
2. Open a terminal in this folder (`infra/federation/volunteer`) and run:

       sudo ./install-linux.sh https://compute.your-community.org/openiotwx

   It asks for your key (you will not see it as you type). It installs BOINC and Podman, builds the forecast runner, and joins the project.
3. Check that it is working:

       boinccmd --get_tasks

   After a few minutes you should see a task. If you installed the BOINC Manager, you can watch it there.

## Is it safe?

- The runner is a small program (under 600 lines in all: `../runner`, `../bundle/loader.mjs` and `../lib`) that you can read.
- The container has no network (`--network=none`), no extra privileges (`--cap-drop=all`), a read-only system, and can write only to its own task folder.
- Before it runs anything it checks the model's files against fingerprints, and runs a tiny **known-answer test**. If your computer gets
  a different answer (a damaged file, a faulty memory chip), it refuses to run and the project does not use your result.

## Stopping

- Pause for a while: BOINC Manager, "Activity", "Suspend".
- Leave the project: `boinccmd --project https://compute.your-community.org/openiotwx detach`
- Remove everything: `sudo apt remove boinc-client podman` (or `dnf remove ...`).

## If something goes wrong

- `boinccmd --get_messages` shows what BOINC is saying.
- A task that ends with "exit code 3" means the known-answer test failed on your computer. Do not worry; just tell the project's steward.
- Other systems (Windows, macOS): install BOINC and Podman Desktop yourself, build the image with
  `podman build -t openiotwx-credit-runner -f volunteer/Containerfile .` from `infra/federation`, and attach to the project in the BOINC Manager.
  This route is less tested.

## Facts, honestly

The scripts in this folder have been read and syntax-checked, but have **not** been run on a real BOINC client with Podman. If a step
fails on your system, the cause is most likely a difference in your BOINC or Podman version. Tell the steward what the message said.
