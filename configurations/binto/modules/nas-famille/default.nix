{
  config,
  mainUser,
  pkgs,
  ...
}: let
  nasHost = "nas-famille";

  # Not in the Nix store on purpose: create it by hand (root:root, 0600) with
  #   username=...
  #   password=...
  credentialsFile = "/etc/nas-famille.cred";
  user = config.users.users.${mainUser};
in {
  system.fsPackages = [pkgs.cifs-utils];

  networking.hosts."10.0.0.235" = [nasHost];

  fileSystems."/mnt/nas-famille/music" = {
    device = "//${nasHost}/Music";
    fsType = "cifs";
    options = [
      "credentials=${credentialsFile}"
      "uid=${toString user.uid}"
      "gid=${toString config.users.groups.${user.group}.gid}"

      # Never block boot or switch: only mount on first access,
      # give up quickly if the NAS is unreachable, unmount when idle.
      "noauto"
      "nofail"
      "_netdev"
      "x-systemd.automount"
      "x-systemd.idle-timeout=300"
      "x-systemd.mount-timeout=10s"
      "x-systemd.device-timeout=5s"
    ];
  };
}
