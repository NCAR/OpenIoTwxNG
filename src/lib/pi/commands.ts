/**
 * Commands for the Raspberry Pi LoRa gateway. The gateway code is served by this site itself (public/pi-gateway, copied from
 * firmware/pi-gateway), and one installer downloads it, points it at the person's own account, asks for the
 * station's API key, and installs the service. Nothing is fetched from anywhere else.
 */
export const SERVICE = "lora-gateway";
export const CODE_DIR = "~/openiotwx-gateway";

export type PiInput = {
  user: string;
  hostname: string;
};

export const DEFAULTS: PiInput = {
  user: "pi",
  hostname: "lora-gateway",
};

/** Linux account names Raspberry Pi Imager accepts. */
export const validUser = (u: string) => /^[a-z_][a-z0-9_-]{0,31}$/.test(u);
export const validHost = (h: string) => /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(h);

export function sshCommand(i: PiInput) {
  return `ssh ${i.user}@${i.hostname}.local`;
}

const DEFAULT_SITE = "https://openiotwx.k8s.ucar.edu";

/** The address of this site, with no trailing slash and nothing that could break out of a shell command. */
export function siteBase(origin: string): string {
  const o = origin.replace(/\/+$/, "");
  return /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(o) ? o : DEFAULT_SITE;
}

/** Download the installer and run it. The installer does everything else. A site other than the default is passed on to it. */
export function installCommand(origin: string): string {
  const site = siteBase(origin);
  const run = site === DEFAULT_SITE ? "bash install.sh" : `IOTWX_SITE=${site} bash install.sh`;
  return `curl -fsSL ${site}/pi-gateway/install.sh -o install.sh\n${run}`;
}

/** What the installer does after it asks its questions, for people who want to see it. */
export const INSTALL_EXPLAINED = [
  `# downloads pi_lora.py, mqtt_setup.py and the start-up files into ${CODE_DIR}`,
  "# writes pi_config.json: this site's address, so readings go over HTTPS",
  "# saves the station's API key in /etc/lora-gateway.env (root only)",
  "sudo cp lora-gateway.service /etc/systemd/system/lora-gateway.service",
  "sudo systemctl daemon-reload",
  "sudo systemctl enable lora-gateway   # start at every boot",
  "sudo systemctl restart lora-gateway  # start now",
].join("\n");

export const STATUS = "systemctl status lora-gateway";
export const LOGS = "journalctl -u lora-gateway -f";
export const STOP_NOW = "sudo systemctl stop lora-gateway";
export const STOP_FOR_GOOD = "sudo systemctl disable --now lora-gateway";
export const RESTART = "sudo systemctl restart lora-gateway";
