{
  writeShellApplication,
  ffmpeg-full,
  ...
}:
writeShellApplication {
  name = "convert-mkv";

  runtimeInputs = [ffmpeg-full];

  text = ''
    extension="$1"
    file="$2"

    new_file="''${file%."$extension"}.mkv"
    tmp_file="$new_file.tmp"

    printf "\n%s\n" "$file"

    # Same path when the file is e.g. an mp4 with a .mkv extension:
    # it then gets replaced by a real mkv.
    in_place=false
    [ "$new_file" = "$file" ] && in_place=true

    if ! $in_place && [ -e "$new_file" ]; then
      echo "  Skipping: a mkv with the same name already exists" >&2
      exit 0
    fi

    # mov_text subs (common in mp4) can't be copied into mkv so convert them to srt,
    # and drop data streams (e.g. tmcd) which mkv doesn't support.
    # Write to a temp file so a failed remux never leaves a header-only mkv behind.
    if err=$(ffmpeg -nostdin -hide_banner -loglevel error -n -i "$file" \
      -map 0 -map -0:d -c copy -c:s srt \
      -f matroska "$tmp_file" 2>&1); then
      mv "$tmp_file" "$new_file"
      $in_place || rm "$file"
      echo "  Converted to mkv"
    else
      rm -f "$tmp_file"
      echo "  Failed to convert to mkv:" >&2
      while IFS= read -r line; do echo "    $line"; done <<<"$err" >&2
      exit 1
    fi
  '';
}
