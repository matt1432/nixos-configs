{
  config,
  lib,
  mainUser,
  pkgs,
  ...
} @ extraArgs: let
  inherit (lib) getExe;
  inherit (pkgs.appsPackages) extract-subs;
  inherit (pkgs.selfPackages) subscleaner;

  convert-mkv = pkgs.callPackage ./convert.nix {};
  bazarr-bulk = pkgs.callPackage ./syncing.nix ({} // extraArgs);

  hostName = config.networking.hostName;

  # Usage: ntfy-notify <title> <tags> <<< "message"
  ntfy-notify = pkgs.writeShellScriptBin "ntfy-notify" ''
    # Stay under ntfy's 4096 bytes message limit
    head -c 3900 | ${getExe pkgs.curl} -fsS -o /dev/null \
      -H "Title: ${hostName}: $1" \
      -H "Tags: $2" \
      --data-binary @- \
      https://ntfy.nelim.org/nos-alerts ||
      echo "Failed to send ntfy notification" >&2
  '';
in {
  environment.systemPackages = [
    bazarr-bulk
  ];

  systemd = {
    services.manage-subs = {
      onFailure = ["manage-subs-failure.service"];

      serviceConfig = {
        User = mainUser;
        Group = config.users.users.${mainUser}.group;
      };

      path = [
        bazarr-bulk
        convert-mkv
        extract-subs
        ntfy-notify
        subscleaner
      ];

      script = ''
        failed=()
        untagged=()

        # Make sure every video file is a mkv. Skip hardlinked files (e.g. still seeding)
        # since converting them would duplicate them on disk.
        while IFS= read -r -d "" file; do
          convert-mkv "mp4" "$file" </dev/null || failed+=("$file (mp4 to mkv)")
        done < <(find /data/{anime,history,movies,tv} -name '*.mp4' -links 1 -print0)

        # Export subs from mkv files. Subs are only removed from the
        # container once the file isn't hardlinked anymore.
        while IFS= read -r -d "" file; do
          rc=0
          extract-subs "$file" "eng,fre" </dev/null || rc=$?

          case "$rc" in
            0) ;;
            2) untagged+=("$file") ;;
            *) failed+=("$file") ;;
          esac
        done < <(find /data/{anime,history,movies,tv} -name '*.mkv' -print0)

        # Remove ads and stuff in subs
        find /data/{anime,history,movies,tv} -name '*.srt' | subscleaner

        # Bulk sync everything
        # bb movies sync
        # bb tv-shows sync

        if [ "''${#failed[@]}" -ne 0 ]; then
          printf '%s\n' "''${failed[@]#/data/}" |
            ntfy-notify "manage-subs failed on ''${#failed[@]} file(s)" "warning,clapper"
        fi

        if [ "''${#untagged[@]}" -ne 0 ]; then
          printf '%s\n' "''${untagged[@]#/data/}" |
            ntfy-notify "''${#untagged[@]} file(s) have subtitles without a language" "question,clapper"
        fi
      '';
    };

    services.manage-subs-failure = {
      path = [ntfy-notify];
      serviceConfig.Type = "oneshot";
      script = ''
        echo "See: journalctl -u manage-subs" |
          ntfy-notify "manage-subs crashed" "rotating_light,clapper"
      '';
    };

    timers.manage-subs = {
      wantedBy = ["timers.target"];
      partOf = ["manage-subs.service"];
      timerConfig.OnCalendar = ["0:00:00"];
    };
  };
}
