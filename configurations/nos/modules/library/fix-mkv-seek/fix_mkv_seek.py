"""Remux mkv files that ExoPlayer (Jellyfin Android TV) can't seek in.

ExoPlayer's MatroskaExtractor only learns where the Cues (seek index) are
from SeekHead entries, or a Cues element, found before the first Cluster.
It doesn't follow a SeekHead that only points to another SeekHead at the
end of the file, which mkvmerge often writes. When no Cues position is
known, the file is treated as unseekable and every seek goes back to 0.

A lossless remux with a recent mkvmerge puts the Cues entry in the front
SeekHead. Each file is remuxed to a temp file next to it, checked (same
tracks, same duration, now seekable) and only then moved over the original.

Usage: fix-mkv-seek [--state FILE] DIR...

With --state, files that were checked and are fine are remembered by size
and mtime, so later runs only read new or changed files.

Prints one tab separated line per file that needed attention on stdout:
    FIXED    <path>
    NOT_MKV  <path>            (an mp4 with a .mkv extension)
    FAILED   <path>  <reason>
Progress goes to stderr.
"""

import argparse
import io
import json
import os
import re
import signal
import subprocess
import sys

EBML = 0x1A45DFA3
SEGMENT = 0x18538067
SEEKHEAD = 0x114D9B74
SEEK = 0x4DBB
SEEKID = 0x53AB
CLUSTER = 0x1F43B675
CUES = 0x1C53BB6B

# Durations may differ slightly after a remux, e.g. when the original
# header has none and it has to be measured from the packets
MAX_DURATION_DIFF = 2.0

# Save the state every so often so an interrupted run keeps its progress
SAVE_EVERY = 500

current_tmp = None


class State:
    """Files known to be fine: path -> [size, mtime_ns]."""

    def __init__(self, path):
        self.path = path
        self.known = {}
        self.seen = {}
        self.unsaved = 0
        if path and os.path.exists(path):
            with open(path) as f:
                self.known = json.load(f)

    def is_ok(self, file, st):
        entry = self.known.get(file)
        if entry == [st.st_size, st.st_mtime_ns]:
            self.seen[file] = entry
            return True
        return False

    def mark_ok(self, file):
        st = os.stat(file)
        self.seen[file] = [st.st_size, st.st_mtime_ns]
        self.unsaved += 1
        if self.unsaved >= SAVE_EVERY:
            self.save(partial=True)

    def save(self, partial=False):
        if not self.path:
            return
        # A full run only keeps the files it saw, which drops deleted ones.
        # A partial save keeps everything so nothing is checked twice.
        data = {**self.known, **self.seen} if partial else self.seen
        tmp = f"{self.path}.tmp"
        with open(tmp, "w") as f:
            json.dump(data, f)
        os.replace(tmp, self.path)
        self.unsaved = 0


state = State(None)


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def report(*fields):
    print("\t".join(fields), flush=True)


def read_vint(f, keep_marker):
    b = f.read(1)
    if not b:
        raise EOFError("unexpected end of file")
    first = b[0]
    length = 1
    mask = 0x80
    while length <= 8 and not first & mask:
        mask >>= 1
        length += 1
    if length > 8:
        raise ValueError("invalid EBML variable size integer")
    value = first if keep_marker else first & (mask - 1)
    rest = f.read(length - 1)
    if len(rest) != length - 1:
        raise EOFError("unexpected end of file")
    for c in rest:
        value = (value << 8) | c
    unknown = not keep_marker and value == (1 << (7 * length)) - 1
    return value, unknown


def read_header(f):
    eid, _ = read_vint(f, True)
    size, unknown = read_vint(f, False)
    return eid, None if unknown else size


def seekhead_has_cues(data):
    b = io.BytesIO(data)
    while b.tell() < len(data):
        eid, size = read_header(b)
        if eid != SEEK:
            b.seek(size, 1)
            continue
        entry = io.BytesIO(b.read(size))
        while entry.tell() < size:
            iid, isize = read_header(entry)
            value = entry.read(isize)
            if iid == SEEKID and int.from_bytes(value, "big") == CUES:
                return True
    return False


def check(path):
    """Returns "ok", "affected", "not-mkv" or "no-cluster"."""
    with open(path, "rb") as f:
        if f.read(12)[4:8] == b"ftyp":
            return "not-mkv"
        f.seek(0)
        eid, size = read_header(f)
        if eid != EBML:
            raise ValueError("not an EBML file")
        f.seek(size, 1)
        eid, seg_size = read_header(f)
        if eid != SEGMENT:
            raise ValueError("no Segment after the EBML header")
        seg_end = None if seg_size is None else f.tell() + seg_size
        while seg_end is None or f.tell() < seg_end:
            try:
                eid, size = read_header(f)
            except EOFError:
                break
            if eid == CLUSTER:
                return "affected"
            if eid == CUES:
                return "ok"
            if size is None:
                # Unknown sized top level element (e.g. a live recording),
                # a remux writes proper sizes and Cues
                return "affected"
            if eid == SEEKHEAD:
                if seekhead_has_cues(f.read(size)):
                    return "ok"
                continue
            f.seek(size, 1)
        return "no-cluster"


def tracks(path):
    out = subprocess.run(["mkvmerge", "-J", path], capture_output=True, text=True, check=True).stdout
    return sorted(f"{t['type']}:{t['codec']}" for t in json.loads(out)["tracks"])


def duration(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
        capture_output=True, text=True,
    ).stdout.strip()
    try:
        return float(out)
    except ValueError:
        pass

    # No duration in the header: read every packet of the first video stream
    err = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-stats", "-i", path, "-map", "0:v:0", "-c", "copy", "-f", "null", "-"],
        capture_output=True, text=True,
    ).stderr
    times = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", err)
    if not times:
        return None
    h, m, s = times[-1]
    return int(h) * 3600 + int(m) * 60 + float(s)


def fix(path):
    """Returns None on success, or the reason it failed."""
    global current_tmp
    directory, name = os.path.split(path)
    tmp = os.path.join(directory, f".seekfix.{name}")
    current_tmp = tmp
    try:
        # mkvmerge: 0 = ok, 1 = ok with warnings, 2 = error
        proc = subprocess.run(["mkvmerge", "-q", "-o", tmp, path], capture_output=True, text=True)
        if proc.returncode >= 2 or not os.path.getsize(tmp):
            return f"mkvmerge failed: {(proc.stdout + proc.stderr).strip()[:300]}"

        before, after = tracks(path), tracks(tmp)
        if before != after:
            return f"tracks differ after remux: {before} vs {after}"

        d_before, d_after = duration(path), duration(tmp)
        if d_before is None or d_after is None:
            return f"couldn't read duration ({d_before}s vs {d_after}s)"
        if abs(d_before - d_after) > MAX_DURATION_DIFF:
            return f"duration differs after remux: {d_before:.1f}s vs {d_after:.1f}s"

        if check(tmp) != "ok":
            return "still not seekable after remux"

        st = os.stat(path)
        os.chmod(tmp, st.st_mode & 0o7777)
        try:
            os.chown(tmp, st.st_uid, st.st_gid)
        except PermissionError:
            pass
        os.utime(tmp, ns=(st.st_atime_ns, st.st_mtime_ns))
        os.replace(tmp, path)
        return None
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        return f"{type(e).__name__}: {e}"
    finally:
        current_tmp = None
        if os.path.exists(tmp):
            os.remove(tmp)


def on_signal(signum, _frame):
    if current_tmp and os.path.exists(current_tmp):
        os.remove(current_tmp)
    state.save(partial=True)
    sys.exit(128 + signum)


def main(dirs):
    signal.signal(signal.SIGINT, on_signal)
    signal.signal(signal.SIGTERM, on_signal)

    counts = {"cached": 0, "ok": 0, "hardlinked": 0, "fixed": 0, "not-mkv": 0, "failed": 0}
    for root in dirs:
        for dirpath, _, files in os.walk(root):
            for name in sorted(files):
                if not name.lower().endswith(".mkv") or name.startswith(".seekfix."):
                    continue
                path = os.path.join(dirpath, name)

                # Remuxing a hardlinked file (e.g. still seeding) would
                # duplicate it on disk. It gets fixed once it isn't anymore.
                try:
                    st = os.stat(path)
                    if st.st_nlink > 1:
                        counts["hardlinked"] += 1
                        continue
                    if state.is_ok(path, st):
                        counts["cached"] += 1
                        continue
                    result = check(path)
                except (OSError, ValueError) as e:
                    counts["failed"] += 1
                    report("FAILED", path, f"couldn't read: {e}")
                    continue

                if result == "ok":
                    counts["ok"] += 1
                    state.mark_ok(path)
                elif result == "not-mkv":
                    counts["not-mkv"] += 1
                    report("NOT_MKV", path)
                elif result == "no-cluster":
                    counts["failed"] += 1
                    report("FAILED", path, "no video data found, the file is probably truncated")
                else:
                    log(f"Remuxing {path}")
                    reason = fix(path)
                    if reason is None:
                        counts["fixed"] += 1
                        state.mark_ok(path)
                        report("FIXED", path)
                    else:
                        counts["failed"] += 1
                        report("FAILED", path, reason)

    state.save()
    log(" ".join(f"{k}={v}" for k, v in counts.items()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Remux mkv files that ExoPlayer can't seek in.")
    parser.add_argument("--state", help="JSON file remembering files already checked")
    parser.add_argument("dirs", nargs="+", metavar="DIR")
    args = parser.parse_args()

    state = State(args.state)
    main(args.dirs)
