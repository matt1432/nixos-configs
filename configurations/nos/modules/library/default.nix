{
  config,
  lib,
  mainUser,
  pkgs,
  ...
}: let
  inherit (lib) getExe;
  inherit (pkgs.appsPackages) extract-subs sync-subs;
  inherit (pkgs.selfPackages) subscleaner;

  convert-mkv = pkgs.callPackage ./convert.nix {};
  fix-mkv-seek = pkgs.callPackage ./fix-mkv-seek {};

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
    sync-subs
  ];

  systemd = {
    services.manage-library = {
      onFailure = ["manage-library-failure.service"];

      # Restarting a run started by the timer starts its RuntimeMaxSec over,
      # so it could still be running during the snapraid sync at 06:00
      restartIfChanged = false;

      serviceConfig = {
        User = mainUser;
        Group = config.users.users.${mainUser}.group;

        # Keeps track of which subtitles have already been synced, the
        # cached transcripts and the whisper models
        StateDirectory = "manage-library";

        # Syncing the whole library takes a while so don't get in the way of anything else
        Nice = 19;
        IOSchedulingClass = "idle";

        # Be done before the snapraid sync at 06:00. Stopping it is safe since files
        # are only replaced once their remux is complete.
        RuntimeMaxSec = "6h";
      };

      environment.HF_HOME = "/var/lib/manage-library/models";

      path = [
        convert-mkv
        extract-subs
        fix-mkv-seek
        ntfy-notify
        subscleaner
        sync-subs
      ];

      script = ''
        # Don't rewrite files in the array while snapraid-sync is running
        # (it's a oneshot so it stays activating for the whole sync)
        while [ "$(${pkgs.systemd}/bin/systemctl show -P ActiveState snapraid-sync)" = activating ]; do
          sleep 60
        done

        failed=()
        untagged=()
        kept=()
        rejected=()
        mislabeled=()
        # Named after the day the run started since it can go past midnight
        day="$(date +%F)"
        logs="$STATE_DIRECTORY/logs"
        mkdir -p "$logs"
        dirs=(/data/{anime,history,movies,tv})
        state="$STATE_DIRECTORY/synced.json"

        echo "==> Converting mp4 files to mkv"
        # Make sure every video file is a mkv. Skip hardlinked files (e.g. still seeding)
        # since converting them would duplicate them on disk.
        while IFS= read -r -d "" file; do
          convert-mkv "mp4" "$file" </dev/null || failed+=("$file (mp4 to mkv)")
        done < <(find "''${dirs[@]}" -name '*.mp4' -links 1 -print0)

        echo "==> Extracting subtitles from mkv files"
        # Export subs from mkv files. Subs are only removed from the
        # container once the file isn't hardlinked anymore.
        #
        # Reading the files is the bottleneck so every drive of the mergerfs pool gets
        # its own worker. Workers use the paths on the drives so the subs and remuxes
        # get written next to the videos instead of on whichever drive mergerfs picks.
        exec 3>&1
        while IFS=$'\t' read -r kind file; do
          case "$kind" in
            FAILED) failed+=("$file") ;;
            UNTAGGED) untagged+=("$file") ;;
            KEPT) kept+=("$file") ;;
          esac
        done < <(
          for drive in ${config.fileSystems."MergerFS Data".device}; do
            (
              cd "$drive" || exit
              subdirs=()
              for dir in "''${dirs[@]#/data/}"; do
                if [ -d "$dir" ]; then subdirs+=("$dir"); fi
              done
              if [ "''${#subdirs[@]}" -eq 0 ]; then exit; fi

              # A full drive can't even fit the subs, let mergerfs put them on another one
              root="$drive"
              if [ "$(df --output=avail -B1G . | tail -1)" -lt 1 ]; then root=/data; fi

              while IFS= read -r -d "" file; do
                rc=0
                # Its logs go to the journal, this subshell's stdout is read above
                extract-subs "$root/$file" "eng,fre" "$STATE_DIRECTORY/kept-subs.tsv" "$STATE_DIRECTORY/done-files.tsv" </dev/null >&3 || rc=$?

                case "$rc" in
                  0) ;;
                  2) printf 'UNTAGGED\t/data/%s\n' "$file" ;;
                  3) printf 'KEPT\t/data/%s\n' "$file" ;;
                  *) printf 'FAILED\t/data/%s\n' "$file" ;;
                esac
              done < <(find "''${subdirs[@]}" -name '*.mkv' -print0)
            ) &
          done
          wait
        )
        exec 3>&-

        echo "==> Fixing mkv files that can't be seeked in on Android TV"
        # Remux mkv files whose seek index isn't listed at the start of the file, which
        # ExoPlayer needs to seek when direct playing. Runs after the steps above since
        # they rewrite files. Also turns mp4 files with a .mkv extension into real mkv files.
        while IFS=$'\t' read -r kind file reason; do
          case "$kind" in
            FAILED) failed+=("$file (seek fix: $reason)") ;;
            NOT_MKV) convert-mkv "mkv" "$file" </dev/null || failed+=("$file (mp4 named mkv to mkv)") ;;
          esac
        done < <(fix-mkv-seek --state "$STATE_DIRECTORY/seek-checked.json" "''${dirs[@]}" </dev/null)
        wait "$!" || failed+=("fix-mkv-seek exited with an error, see journalctl -u manage-library")

        # TODO: The steps below haven't run yet. They're disabled until I can be
        # there to test them in case anything goes wrong.
        #
        # TODO: Once they're back, add back the following triggers in jellyfin:
        # "Extract Chapter Images" Daily at 07:00 with time limit of 4h
        # "Generate Trickplay Images" Daily at 08:00 with time limit of 4h
        # "Detect and Analyze Media Segments" Daily at 12:00 AM
        # "Media Segment Scan" Every 12 hours
        # And turn back on "Automatically Analyze New Media" in the General settings of Intro Skipper

        # echo "==> Backing up new subtitles"
        # # Keep an untouched copy of new subs before anything modifies them
        # sync-subs backup --state "$state" "''${dirs[@]}" </dev/null ||
        #   failed+=("sync-subs backup exited with an error, see journalctl -u manage-library")
        #
        # echo "==> Cleaning subtitles"
        # # Remove ads and stuff in subs
        # find "''${dirs[@]}" -name '*.srt' | subscleaner
        #
        # echo "==> Syncing subtitles"
        # # Sync subs to whisper transcripts of the audio. Only new or changed subs get synced.
        # # Transcribing takes a couple of minutes per audio track so the library is done
        # # over many nights.
        # while IFS=$'\t' read -r kind file reason; do
        #   case "$kind" in
        #     FAILED) failed+=("$file (sync: $reason)") ;;
        #     REJECTED) rejected+=("$file ($reason)") ;;
        #     MISLABELED) mislabeled+=("$file ($reason)") ;;
        #   esac
        # done < <(sync-subs sync --state "$state" --limit 50 "''${dirs[@]}" </dev/null)
        # wait "$!" || failed+=("sync-subs exited with an error, see journalctl -u manage-library")

        # Usage: report <kind> <title> <tags> [files...]
        # The lists can be way longer than what fits in a notification, so
        # they go in a log file and the notification only points to it.
        report() {
          local kind="$1" title="$2" tags="$3"
          shift 3
          if [ "$#" -eq 0 ]; then return; fi

          local log="$logs/$day-$kind.log"
          printf '%s\n' "''${@#/data/}" >"$log"
          echo "$log" | ntfy-notify "$# $title" "$tags"
        }

        report failed "file(s) failed in manage-library" "warning,clapper" "''${failed[@]}"
        report untagged "file(s) have subtitles without a language" "question,clapper" "''${untagged[@]}"
        report kept "file(s) have subtitles kept in the container: a different file has their name" \
          "pencil,clapper" "''${kept[@]}"
        report rejected "subtitle(s) weren't synced: the result couldn't be trusted" \
          "pencil,clapper" "''${rejected[@]}"
        report mislabeled "subtitle(s) aren't in the language of their name" \
          "pencil,clapper" "''${mislabeled[@]}"
      '';
    };

    services.manage-library-failure = {
      path = [ntfy-notify];
      serviceConfig.Type = "oneshot";
      script = ''
        # Hitting RuntimeMaxSec is expected, the next run picks up where it stopped
        if [ "$(${pkgs.systemd}/bin/systemctl show -P Result manage-library)" = timeout ]; then
          exit 0
        fi

        echo "See: journalctl -u manage-library" |
          ntfy-notify "manage-library crashed" "rotating_light,clapper"
      '';
    };

    timers.manage-library = {
      wantedBy = ["timers.target"];
      partOf = ["manage-library.service"];
      timerConfig.OnCalendar = ["0:00:00"];
    };
  };
}
