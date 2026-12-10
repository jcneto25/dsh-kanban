#!/bin/sh
# A `gh` stand-in for the source tests: answers the three calls the service makes.
case "$1 $2" in
  "repo view") echo "https://github.com/jcneto/social-story" ;;
  "auth status") echo "github.com: logged in" ;;
  "issue list")
    cat <<'JSON'
[{"number":12,"title":"Fix the wizard","url":"https://github.com/o/r/issues/12","state":"OPEN","body":"steps","labels":[{"name":"bug"}]},
 {"number":13,"title":"Add export","url":"https://github.com/o/r/issues/13","state":"OPEN","body":"","labels":[{"name":"enhancement"}]}]
JSON
    ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
