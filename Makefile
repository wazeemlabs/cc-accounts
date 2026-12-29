# make test runs every suite that can run here; make lint checks the shell scripts.
.PHONY: test test-shell test-python test-plugin lint

test: test-shell test-python test-plugin

test-shell:
	bash tests/cca.test.sh
	bash tests/init.test.sh
	bash tests/token.test.sh
	bash tests/subcommand.test.sh
	bash tests/share.test.sh
	bash tests/job.test.sh

test-python:
	python3 -m unittest discover -s tests

# Needs Claude Code installed; skipped with a note where it is not.
test-plugin:
	@if command -v claude >/dev/null; then \
		claude plugin validate plugin && claude plugin test plugin; \
	else \
		echo "test-plugin: Claude Code is not installed, skipped"; \
	fi

lint:
	shellcheck -x bin/cca libexec/cca-manage.sh libexec/cca-token.sh install.sh tests/*.sh
	python3 -m py_compile libexec/cca-setup libexec/cca-sync libexec/cca-keep-args libexec/cca-stream libexec/cca-stream-lines libexec/cca-spend libexec/cca-usage libexec/cca-reopen plugin/hooks/hook_input.py plugin/hooks/record-tasks.py plugin/hooks/remind-title.py plugin/hooks/prune.py plugin/hooks/prune_tails.py plugin/hooks/transcript_rows.py plugin/hooks/own.py plugin/hooks/footprint.py plugin/hooks/open_sessions.py plugin/hooks/end_guard.py
	perl -c libexec/cca-job
