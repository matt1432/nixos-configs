"""GPU side of sync-subs: transcribes audio tracks and syncs srt files to them.

Usage:
    sync-subs-helper transcribe < JOBS
    sync-subs-helper sync SRT TRANSCRIPT_JSON OUT_SRT

`transcribe` loads the model once and reads one job per line on stdin as JSON:
{"video": str, "index": int, "lang": str|"auto", "out": str}. It writes
{"language": str, "words": [{"w", "s", "e"}]} to each job's `out` and prints
one line per job on stdout, in order: {"out": str} or {"out": str, "error": str}.
The audio of the next job is decoded while the current one is transcribed, and
the words of the previous one are aligned.

`sync` writes the synced srt to OUT_SRT and prints a report as JSON on stdout.
The caller decides whether the report is good enough to keep the result.

Exit codes: 0 ok, 1 failure, 75 the GPU is unavailable so try again later.
"""

import bisect
import json
import math
import queue
import re
import statistics
import subprocess
import sys
import threading
import unicodedata
from collections import Counter

EXIT_FAILURE = 1
EXIT_TEMPFAIL = 75

# Transcription: turbo transcribes almost twice as fast as large-v3 and syncs as well
WHISPER_MODEL = "large-v3-turbo"
SAMPLE_RATE = 16000
BATCH_SIZE = 16
# Each decoded track takes ~200MB of memory
DECODE_AHEAD = 2

# Global sync
MAX_SHIFT = 600  # seconds
SWITCH_PENALTY = 25.0  # cost of changing the offset between two cues
SPEECH_WEIGHT = 1.0
RARE_WORD = 3.0  # minimum weight of a word to vote for an offset
CANDIDATES = 40
# Drift: fine grid around 1 plus the usual framerate conversions
SCALES = [1 + x / 2000 for x in range(-20, 21)] + [23.976 / 25, 25 / 23.976]

# Fine tuning
LEAD = 0.1  # show cues slightly before their first word is said
SNAP = 1.5  # seconds around a cue to look for its first words
MIN_DELTAS = 5

# Report
WINDOW = 300  # seconds
MIN_SEGMENT = 20  # anchored cues, shorter runs of the same offset are suspicious
STEADY = 1.0  # seconds, offsets closer than this in a window are the same part

# Spoiler splitting
SPLIT_MIN_DURATION = 2.0
MIN_PAUSE = 0.15
MIN_PART = 0.3


# --- srt -------------------------------------------------------------------


def parse_srt(path):
    with open(path, encoding="utf-8-sig", errors="replace") as f:
        text = f.read()
    cues = []
    for block in re.split(r"\n\s*\n", text.replace("\r", "").strip()):
        lines = block.split("\n")
        idx = next((i for i, line in enumerate(lines) if "-->" in line), None)
        if idx is None:
            continue
        m = re.match(
            r"\s*(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)",
            lines[idx],
        )
        if not m:
            continue
        g = [int(x) for x in m.groups()]
        start = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000
        end = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000
        cues.append({"start": start, "end": end, "lines": lines[idx + 1:]})
    return cues


def fmt(t):
    ms = max(0, round(t * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


def write_srt(path, cues):
    with open(path, "w", encoding="utf-8") as f:
        for i, c in enumerate(cues, 1):
            f.write(f"{i}\n{fmt(c['start'])} --> {fmt(c['end'])}\n")
            f.write("\n".join(c["lines"]) + "\n\n")


def tokens(text):
    """Lowercase words without accents, tags or sound descriptions."""
    text = re.sub(r"<[^>]+>|\{[^}]*\}|\[[^\]]*\]", " ", text)
    text = unicodedata.normalize("NFKD", text.lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = text.replace("œ", "oe").replace("æ", "ae")
    return re.findall(r"[a-z0-9]+", text)


# --- transcribe ------------------------------------------------------------


def load_audio(video, index):
    """Decodes one audio track to 16kHz mono, which is what whisper expects."""
    import numpy as np

    out = subprocess.run(
        [
            "ffmpeg", "-nostdin", "-v", "error", "-i", video,
            "-map", f"0:a:{index}", "-ac", "1", "-ar", str(SAMPLE_RATE),
            "-f", "s16le", "-",
        ],
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(out, np.int16).astype(np.float32) / 32768.0


def decode_jobs(jobs):
    """Reads the jobs on stdin and decodes their audio, a few ahead of the GPU."""
    for line in sys.stdin:
        if not line.strip():
            continue
        job = json.loads(line)
        try:
            jobs.put((job, load_audio(job["video"], int(job["index"])), None))
        except subprocess.CalledProcessError as e:
            error = e.stderr.decode(errors="replace").strip().split("\n")[-1]
            jobs.put((job, None, f"couldn't decode the audio: {error}"))
        # The GPU would wait forever for a job if this thread died
        except Exception as e:
            jobs.put((job, None, f"couldn't decode the audio: {e}"))
    jobs.put(None)


def speed_up_alignment():
    """Replaces the slow parts of whisperx's alignment, which keep the GPU waiting.

    Its trellis loops over every audio frame with torch operations on tiny
    tensors, these do the same in numpy with the same float32 math. It also
    reloads the sentence splitter for every segment, which only needs loading once.
    """
    import functools

    import numpy as np
    import torch
    from whisperx import alignment

    def get_trellis(emission, tokens, blank_id=0):
        e = emission.numpy()
        num_frame, num_tokens = e.shape[0], len(tokens)
        trellis = np.empty((num_frame + 1, num_tokens + 1), np.float32)
        trellis[0, 0] = 0
        # torch accumulates float32 sums in float64
        trellis[1:, 0] = np.cumsum(e[:, blank_id], dtype=np.float64)
        trellis[0, -num_tokens:] = -np.inf
        trellis[-num_tokens:, 0] = np.inf
        stay = e[:, blank_id]
        change = e[:, tokens]
        for t in range(num_frame):
            np.maximum(trellis[t, 1:] + stay[t], trellis[t, :-1] + change[t], out=trellis[t + 1, 1:])
        return torch.from_numpy(trellis)

    def backtrack(trellis, emission, tokens, blank_id=0):
        tr = trellis.numpy()
        e = emission.numpy()
        j = tr.shape[1] - 1
        path = []
        for t in range(int(np.argmax(tr[:, j])), 0, -1):
            stayed = tr[t - 1, j] + e[t - 1, blank_id]
            changed = tr[t - 1, j - 1] + e[t - 1, tokens[j - 1]]
            prob = float(np.exp(e[t - 1, tokens[j - 1] if changed > stayed else blank_id]))
            path.append(alignment.Point(j - 1, t - 1, prob))
            if changed > stayed:
                j -= 1
                if j == 0:
                    break
        else:
            return None
        return path[::-1]

    alignment.get_trellis = get_trellis
    alignment.backtrack = backtrack
    alignment.nltk_load = functools.cache(alignment.nltk_load)


class Aligner:
    """Aligns the words of one transcript while the GPU transcribes the next."""

    def __init__(self, results):
        from concurrent.futures import ThreadPoolExecutor

        self.results = results
        self.models = {}
        self.pool = ThreadPoolExecutor(1)
        self.pending = None

    def submit(self, job, audio, result):
        self.wait()
        self.pending = self.pool.submit(self.align, job, audio, result)

    def wait(self):
        """Waits for the current job, so the results stay in the order of the jobs."""
        if self.pending:
            pending, self.pending = self.pending, None
            pending.result()

    def align(self, job, audio, result):
        import whisperx

        code = result["language"]
        if code not in self.models:
            self.models[code] = whisperx.load_align_model(language_code=code, device="cuda")
        align_model, meta = self.models[code]
        aligned = whisperx.align(result["segments"], align_model, meta, audio, "cuda")

        words = [
            {"w": w["word"], "s": round(w["start"], 3), "e": round(w["end"], 3)}
            for s in aligned["segments"]
            for w in s.get("words", [])
            if "start" in w
        ]
        with open(job["out"], "w") as f:
            json.dump({"language": code, "words": words}, f)
        print(f"{len(words)} words in {code}", file=sys.stderr)
        print(json.dumps({"out": job["out"]}), file=self.results, flush=True)


def transcribe():
    import torch
    import whisperx

    if not torch.cuda.is_available():
        print("CUDA is unavailable", file=sys.stderr)
        return EXIT_TEMPFAIL

    # whisperx prints some of its logs on stdout, which is only for the results.
    # Its logger keeps the stdout of when its first module gets imported.
    results, sys.stdout = sys.stdout, sys.stderr
    speed_up_alignment()

    jobs = queue.Queue(DECODE_AHEAD)
    threading.Thread(target=decode_jobs, args=(jobs,), daemon=True).start()
    aligner = Aligner(results)

    try:
        model = whisperx.load_model(WHISPER_MODEL, "cuda", compute_type="float16")

        while (item := jobs.get()) is not None:
            job, audio, error = item
            if error:
                aligner.wait()
                print(json.dumps({"out": job["out"], "error": error}), file=results, flush=True)
                continue

            language = None if job["lang"] == "auto" else job["lang"]
            result = model.transcribe(audio, batch_size=BATCH_SIZE, language=language)
            aligner.submit(job, audio, result)

        aligner.wait()
    # whisper's CTranslate2 raises a RuntimeError instead of torch's
    except (torch.cuda.OutOfMemoryError, RuntimeError) as e:
        if isinstance(e, RuntimeError) and "out of memory" not in str(e):
            raise
        print("Not enough GPU memory", file=sys.stderr)
        return EXIT_TEMPFAIL
    finally:
        aligner.pool.shutdown(cancel_futures=True)

    return 0


# --- sync ------------------------------------------------------------------


class Transcript:
    def __init__(self, path):
        with open(path) as f:
            data = json.load(f)
        self.words = sorted(
            (w["s"], w["e"], t) for w in data["words"] for t in tokens(w["w"])
        )
        self.times = [w[0] for w in self.words]

        # Rare words are much better anchors than "the" or "je"
        self.counts = Counter(t for _, _, t in self.words)
        self.by_token = {}
        for s, _, t in self.words:
            self.by_token.setdefault(t, []).append(s)

        # Speech as merged word intervals
        self.speech = []
        for s, e, _ in self.words:
            if self.speech and s <= self.speech[-1][1] + 0.3:
                self.speech[-1][1] = max(self.speech[-1][1], e)
            else:
                self.speech.append([s, e])
        self.speech_starts = [s for s, _ in self.speech]

    def weight(self, token):
        if token not in self.counts:
            return 0.0
        return math.log(len(self.words) / (1 + self.counts[token]))

    def between(self, a, b):
        lo = bisect.bisect_left(self.times, a)
        hi = bisect.bisect_right(self.times, b)
        return range(lo, hi)

    def overlap(self, a, b):
        """Share of [a, b] during which someone is talking."""
        i = max(0, bisect.bisect_right(self.speech_starts, a) - 1)
        total = 0.0
        while i < len(self.speech) and self.speech[i][0] < b:
            s, e = self.speech[i]
            total += max(0.0, min(b, e) - max(a, s))
            i += 1
        return total / max(b - a, 0.01)

    def first_words_at(self, toks, start, radius):
        """Offsets to every spot near start where the cue's first two words are said."""
        hits = []
        for k in self.between(start - radius, start + radius):
            if (
                k + 1 < len(self.words)
                and self.words[k][2] == toks[0]
                and self.words[k + 1][2] == toks[1]
            ):
                hits.append(self.words[k][0] - start)
        return hits


class Syncer:
    def __init__(self, cues, tr):
        self.cues = cues
        self.tr = tr
        self.toks = [tokens(" ".join(c["lines"])) for c in cues]
        self.sets = [sorted(set(t)) for t in self.toks]

    def score(self, i, start, end, off):
        """How well a cue fits at an offset: shared words plus speech overlap."""
        present = {
            self.tr.words[k][2]
            for k in self.tr.between(start + off - 0.5, end + off + 0.5)
        }
        anchors = sum(self.tr.weight(t) for t in self.sets[i] if t in present)
        speech = self.tr.overlap(start + off, end + off)
        return anchors + SPEECH_WEIGHT * speech, anchors

    def candidates(self, starts, ends):
        """Offsets voted for by the rare words shared with the transcript."""
        votes = Counter()
        for i, toks in enumerate(self.sets):
            mid = (starts[i] + ends[i]) / 2
            for t in toks:
                wt = self.tr.weight(t)
                if wt < RARE_WORD:
                    continue
                for s in self.tr.by_token.get(t, []):
                    if abs(s - mid) <= MAX_SHIFT:
                        votes[round((s - mid) * 2) / 2] += wt
        cands = []
        for d, _ in votes.most_common():
            if all(abs(d - c) >= 1.0 for c in cands):
                cands.append(d)
            if len(cands) == CANDIDATES:
                break
        return cands

    def best_path(self, starts, ends, cands):
        """Dynamic program: one offset per cue, changing it costs SWITCH_PENALTY."""
        k = len(cands)
        table = [
            [self.score(i, starts[i], ends[i], o)[0] for o in cands]
            for i in range(len(self.cues))
        ]
        dp = table[0][:]
        back = []
        for i in range(1, len(self.cues)):
            top = max(range(k), key=lambda j: dp[j])
            row, brow = [], []
            for j in range(k):
                if dp[j] >= dp[top] - SWITCH_PENALTY:
                    row.append(dp[j] + table[i][j])
                    brow.append(j)
                else:
                    row.append(dp[top] - SWITCH_PENALTY + table[i][j])
                    brow.append(top)
            dp = row
            back.append(brow)
        j = max(range(k), key=lambda j: dp[j])
        total = dp[j]
        path = [j]
        for brow in reversed(back):
            j = brow[j]
            path.append(j)
        path.reverse()
        return total, [cands[j] for j in path]

    def run(self):
        best = None
        for scale in SCALES:
            starts = [c["start"] * scale for c in self.cues]
            ends = [c["end"] * scale for c in self.cues]
            cands = self.candidates(starts, ends)
            if not cands:
                continue
            total, offsets = self.best_path(starts, ends, cands)
            if best is None or total > best[0]:
                best = (total, scale, offsets, starts, ends)
        if best is None:
            return None

        _, scale, offsets, self.starts, self.ends = best

        # Runs of cues sharing the same offset, i.e. the parts between cuts
        self.runs = []
        for i, o in enumerate(offsets):
            if self.runs and self.runs[-1][2] == o:
                self.runs[-1][1] = i
            else:
                self.runs.append([i, i, o])

        self.merged = self.merge_short_runs()
        self.fine_tune_runs()
        self.offsets = [o for a, b, o in self.runs for _ in range(a, b + 1)]
        snapped = self.snap_cues()
        return scale, snapped

    def merge_short_runs(self):
        """Gives short runs the offset of a neighbor run, whichever fits them best.

        Cues whisper can't hear well (songs, shouting, counting) or lines said more
        than once get pulled to wherever their words are said again, which would
        move them far from the cues around them. A real cut shows up as a lasting
        change of offset instead, which leaves a run on each side with many cues
        matching what is said.
        """
        def anchored(run):
            a, b, o = run
            return sum(
                self.score(i, self.starts[i], self.ends[i], o)[1] >= RARE_WORD
                for i in range(a, b + 1)
            )

        merged = set()
        while len(self.runs) > 1:
            counts = [anchored(run) for run in self.runs]
            short = [r for r, n in enumerate(counts) if n < MIN_SEGMENT]
            if not short:
                break
            r = min(short, key=lambda r: counts[r])
            a, b, _ = self.runs[r]
            neighbors = [self.runs[n][2] for n in (r - 1, r + 1) if 0 <= n < len(self.runs)]
            self.runs[r][2] = max(
                neighbors,
                key=lambda o: sum(
                    self.score(i, self.starts[i], self.ends[i], o)[0] for i in range(a, b + 1)
                ),
            )
            merged.update(range(a, b + 1))

            runs = []
            for run in self.runs:
                if runs and runs[-1][2] == run[2]:
                    runs[-1][1] = run[1]
                else:
                    runs.append(run)
            self.runs = runs
        return len(merged)

    def fine_tune_runs(self):
        """Cue starts should come just before their first spoken words."""
        for run in self.runs:
            a, b, o = run
            deltas = []
            for i in range(a, b + 1):
                if len(self.toks[i]) >= 3:
                    hits = self.tr.first_words_at(self.toks[i], self.starts[i] + o, 2)
                    deltas.extend(hits[:1])
            if len(deltas) >= MIN_DELTAS:
                run[2] = o + statistics.median(deltas) - LEAD

    def snap_cues(self):
        """Moves each cue to its own first words when they are said nearby (same language only)."""
        snapped = 0
        for i in range(len(self.cues)):
            if len(self.toks[i]) < 2:
                continue
            start = self.starts[i] + self.offsets[i]
            hits = self.tr.first_words_at(self.toks[i], start, SNAP)
            # Only when there is no doubt about which occurrence it is
            if len(hits) == 1:
                self.offsets[i] += hits[0] - LEAD
                snapped += 1
        return snapped

    def timed(self, i):
        return self.starts[i] + self.offsets[i], self.ends[i] + self.offsets[i]

    def windows(self):
        """Share of cues with anchor words, and speech overlap, per window."""
        windows = {}
        run_of = [r for r, (a, b, _) in enumerate(self.runs) for _ in range(a, b + 1)]
        for i in range(len(self.cues)):
            if not self.toks[i]:
                continue
            s, e = self.timed(i)
            _, anchors = self.score(i, s, e, 0)
            w = windows.setdefault(
                int(s // WINDOW), {"cues": 0, "anchored": 0, "speech": [], "runs": set()}
            )
            w["cues"] += 1
            w["runs"].add(run_of[i])
            w["anchored"] += anchors >= RARE_WORD
            w["speech"].append(self.tr.overlap(s, e))
        return [
            {
                "from": fmt(k * WINDOW)[:8],
                "cues": w["cues"],
                "anchored": round(w["anchored"] / w["cues"], 3),
                "speech": round(statistics.mean(w["speech"]), 3),
                "steady": self.steady(k, w["runs"]),
            }
            for k, w in sorted(windows.items())
        ]

    def steady(self, k, runs):
        """Whether a window has about the same offset as the cues next to it, so it
        is backed by what is matched there even if what is said in it couldn't be
        matched, e.g. songs or action scenes."""
        offsets = [self.runs[r][2] for r in runs]
        if max(offsets) - min(offsets) > STEADY:
            return False
        return any(
            self.timed(self.runs[r][0])[0] < k * WINDOW
            or self.timed(self.runs[r][1])[0] >= (k + 1) * WINDOW
            for r in runs
        )

    def split_point(self, s, e, lines, second_line):
        """Where the next speaker starts: the biggest pause near the expected spot."""
        first = len(" ".join(lines[:second_line]))
        expected = s + (e - s) * first / max(len(" ".join(lines)), 1)
        second = tokens(" ".join(lines[second_line:]))[:1]
        words = self.tr.words
        best, best_val = None, 0.0
        for k in self.tr.between(s + MIN_PART, e - MIN_PART):
            if k == 0:
                continue
            gap = words[k][0] - words[k - 1][1]
            val = gap - 0.5 * abs(words[k][0] - expected) / (e - s)
            # Same language: the next speaker most likely starts with the same word
            if second and words[k][2] == second[0]:
                val += 1.0
            if gap >= MIN_PAUSE and val > best_val:
                best, best_val = words[k][0] - LEAD / 2, val
        return best

    def output(self):
        """The synced cues, with multi speaker cues split to avoid spoilers."""
        out, splits = [], 0
        for i, c in enumerate(self.cues):
            s, e = self.timed(i)
            lines = c["lines"]
            dashed = [
                k for k, line in enumerate(lines)
                if re.match(r"^\s*(<[^>]+>)?\s*-", line)
            ]
            split = None
            if len(dashed) >= 2 and dashed[0] == 0 and e - s >= SPLIT_MIN_DURATION:
                split = self.split_point(s, e, lines, dashed[1])
            if split is None:
                out.append({"start": s, "end": e, "lines": lines})
                continue
            # The first line stays on screen so the context isn't lost
            out.append({"start": s, "end": split, "lines": lines[:dashed[1]]})
            out.append({"start": split, "end": e, "lines": lines})
            splits += 1

        out.sort(key=lambda c: c["start"])
        for a, b in zip(out, out[1:]):
            if a["end"] > b["start"]:
                a["end"] = max(a["start"] + 0.2, b["start"] - 0.02)
        return out, splits


def sync(srt, transcript, out):
    cues = parse_srt(srt)
    tr = Transcript(transcript)
    if not cues or not tr.words:
        print(json.dumps({"error": "no cues or no speech"}))
        return 0

    syncer = Syncer(cues, tr)
    result = syncer.run()
    if result is None:
        print(json.dumps({"error": "no word in common with the transcript"}))
        return 0
    scale, snapped = result

    synced, splits = syncer.output()
    write_srt(out, synced)

    print(json.dumps({
        "cues": len(cues),
        "scale": round(scale, 5),
        "segments": [
            {
                "from": fmt(syncer.starts[a] + o)[:8],
                "cues": b - a + 1,
                "offset": round(o, 3),
            }
            for a, b, o in syncer.runs
        ],
        "merged_cues": syncer.merged,
        "snapped_cues": snapped,
        "split_cues": splits,
        "windows": syncer.windows(),
    }))
    return 0


def main():
    args = sys.argv[1:]
    if args == ["transcribe"]:
        return transcribe()
    if args[:1] == ["sync"] and len(args) == 4:
        return sync(*args[1:])
    print(__doc__, file=sys.stderr)
    return EXIT_FAILURE


sys.exit(main())
