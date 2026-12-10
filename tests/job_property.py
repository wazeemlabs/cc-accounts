"""Property test of the wrapper a background Bash call is sent through
(plugin/hooks/wrap.ts): `cca job run <<'<delimiter>'`, the command, the
delimiter. Each generated command must run byte-identical through it and
straight through `bash -c`, compared by output and exit status. Prints `ok`,
or the first command that differs. Argument: the cca binary."""

import random
import subprocess
import sys

CCA = sys.argv[1]
# Hard bytes for a shell: quotes, escapes, expansions, newlines, unicode.
PIECES = ["'", '"', "\\", "$", "`", "\n", "$HOME", "${x:-y}", "$(echo s)", "`echo t`",
          "*", "?", "[a]", "!", "#", ";", "&&", "|", " ", "\t", "é", "日本", "🙂", "%", "~"]


def payload(rng: random.Random) -> str:
    return "".join(rng.choice(PIECES) if rng.random() < 0.6 else chr(rng.randint(33, 126)) for _ in range(rng.randint(0, 24)))


def shell_word(text: str) -> str:
    return "'" + text.replace("'", "'\\''") + "'"


def commands(rng: random.Random) -> list[str]:
    # Fixed cases first: the empty payload, a trailing backslash, a heredoc,
    # a leading cd, a word that looks like the delimiter, and an exit status.
    fixed = [
        "printf '%s' ''",
        "printf '%s' 'a\\'",
        "cat <<'EOF'\nline $HOME `x`\nEOF",
        "cat <<EOF\nexpanded $((1+2))\nEOF",
        "cd /tmp && pwd",
        "echo CCA_JOB_0000000000000000; exit 7",
        "printf 'no newline at the end'",
        "echo two trailing newlines\n\n",
    ]
    generated = [f"printf '%s' {shell_word(payload(rng))}; exit {rng.randint(0, 3)}" for _ in range(40)]
    generated += [f"x={shell_word(payload(rng))}; printf '[%s]' \"$x\"" for _ in range(20)]
    return fixed + generated


def delimiter(command: str, rng: random.Random) -> str:
    while True:
        word = "CCA_JOB_" + "".join(rng.choice("0123456789abcdef") for _ in range(16))
        if word not in command:
            return word


def wrapped(command: str, word: str) -> str:
    return f"{CCA} job run <<'{word}'\n{command}\n{word}"


def run(script: str) -> tuple[bytes, int]:
    done = subprocess.run(["/bin/bash", "-c", script], capture_output=True, cwd="/", timeout=60)
    return done.stdout + done.stderr, done.returncode


def main() -> None:
    rng = random.Random(20261210)
    for command in commands(rng):
        direct = run(command)
        out, status = run(wrapped(command, delimiter(command, rng)))
        lines = out.split(b"\n")
        # The follower's first line names the job; its last says it ended.
        body = b"\n".join(lines[1:-2]) + (b"\n" if len(lines) > 3 else b"")
        end = b"cca job: ended, status "
        if not out.rstrip(b"\n").split(b"\n")[-1].startswith(end):
            print(f"no end line for {command!r}: {out!r}")
            return
        # The follower ends unfinished output with a newline before its end line.
        expected = direct[0] if direct[0] == b"" or direct[0].endswith(b"\n") else direct[0] + b"\n"
        if (body, status) != (expected, direct[1]):
            print(f"differs for {command!r}: direct {direct!r}, wrapped {(body, status)!r}")
            return
    print("ok")


main()
