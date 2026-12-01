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

    if [ -e "$new_file" ]; then
      echo "Skipping '$file': '$new_file' already exists" >&2
      exit 0
    fi

    # mov_text subs (common in mp4) can't be copied into mkv so convert them to srt,
    # and drop data streams (e.g. tmcd) which mkv doesn't support.
    # Write to a temp file so a failed remux never leaves a header-only mkv behind.
    if ffmpeg -nostdin -n -i "$file" \
      -map 0 -map -0:d -c copy -c:s srt \
      -f matroska "$tmp_file"; then
      mv "$tmp_file" "$new_file"
      rm "$file"
    else
      rm -f "$tmp_file"
      echo "Failed to convert '$file' to mkv" >&2
      exit 1
    fi
  '';
}
