{
  config,
  mainUser,
  pkgs,
  ...
} @ extraArgs: let
  inherit (pkgs.appsPackages) extract-subs;
  inherit (pkgs.selfPackages) subscleaner;

  convert-mkv = pkgs.callPackage ./convert.nix {};
  bazarr-bulk = pkgs.callPackage ./syncing.nix ({} // extraArgs);
in {
  environment.systemPackages = [
    bazarr-bulk
  ];

  systemd = {
    services.manage-subs = {
      serviceConfig = {
        User = mainUser;
        Group = config.users.users.${mainUser}.group;
      };

      path = [
        bazarr-bulk
        convert-mkv
        extract-subs
        subscleaner
      ];

      script = ''
        # Make sure every video file is a mkv. Skip hardlinked files (e.g. still seeding)
        # since converting them would duplicate them on disk.
        find /data/{anime,history,movies,tv} -name '*.mp4' -links 1 -exec convert-mkv "mp4" "{}" \;

        # Export subs from mkv files. Subs are only removed from the
        # container once the file isn't hardlinked anymore.
        find /data/{anime,history,movies,tv} -name '*.mkv' -exec extract-subs "{}" "eng,fre" \;

        # Remove ads and stuff in subs
        find /data/{anime,history,movies,tv} -name '*.srt' | subscleaner

        # Bulk sync everything
        # bb movies sync
        # bb tv-shows sync
      '';
    };

    timers.manage-subs = {
      wantedBy = ["timers.target"];
      partOf = ["manage-subs.service"];
      timerConfig.OnCalendar = ["0:00:00"];
    };
  };
}
