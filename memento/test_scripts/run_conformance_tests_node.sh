#!/bin/bash
# Runs Vitest HTTP conformance tests against a prepared Node.js (Express) build (activate-only variant).
# prepare_environment_node.sh must have run first: it stages, installs and builds.
# This script only starts a local test DNS server and the built app, runs the tests and stops both.
# Usage: run_conformance_tests_node.sh <build_folder> <conformance_tests_folder>
# Exit codes: 69 unrecoverable invocation error, 1 no tests discovered, else Vitest's code.

UNRECOVERABLE_ERROR_EXIT_CODE=69

banner() { echo; echo "===== [$1/8] (activate-only) $2 ====="; }

banner 1 "Toolchain check"
for tool in node pnpm curl; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Error: $tool is not installed."
    exit $UNRECOVERABLE_ERROR_EXIT_CODE
  fi
done
echo "node: $(command -v node) $(node --version)"
echo "pnpm: $(command -v pnpm) $(pnpm --version)"
if [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "Error: Node.js 22 or newer required."
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi

banner 2 "Argument validation"
if [ -z "$1" ] || [ -z "$2" ]; then
  echo "Error: missing argument."
  echo "Usage: $0 <build_folder> <conformance_tests_folder>"
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi

banner 3 "Resolve paths"
case "$1" in /*) BUILD_FOLDER="$1" ;; *) BUILD_FOLDER="$(pwd)/$1" ;; esac
case "$2" in /*) CONFORMANCE_TESTS_FOLDER="$2" ;; *) CONFORMANCE_TESTS_FOLDER="$(pwd)/$2" ;; esac
echo "Build folder (read-only): $BUILD_FOLDER"
echo "Conformance tests folder (read-only): $CONFORMANCE_TESTS_FOLDER"

banner 4 "Verify the prepared environment"
WORKING_FOLDER="/tmp/node_conformance_$(basename "$BUILD_FOLDER")"
echo "Working folder (owned by prepare_environment_node.sh, never deleted here): $WORKING_FOLDER"
for required in "$WORKING_FOLDER" "$WORKING_FOLDER/node_modules" "$WORKING_FOLDER/dist/server.js" "$WORKING_FOLDER/.prepared_env"; do
  if [ ! -e "$required" ]; then
    echo "Error: prepared environment missing ($required) - did you run prepare_environment_node.sh $BUILD_FOLDER first?"
    exit $UNRECOVERABLE_ERROR_EXIT_CODE
  fi
done
echo "activate-only variant: found $WORKING_FOLDER/node_modules and $WORKING_FOLDER/dist/server.js from a prior prepare_environment_node.sh run"

banner 5 "Enter the working directory"
cd "$WORKING_FOLDER" 2>/dev/null
if [ $? -ne 0 ]; then
  echo "Error: cannot enter $WORKING_FOLDER"
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi
echo "cwd: $(pwd)"

banner 6 "Activate the prepared environment"
# The port is the one chosen by the prepare script.
. ./.prepared_env
export PORT="$APP_PORT"
export APP_BASE_URL="http://localhost:${APP_PORT}"
# The app and the tests read APP_BASE_URL; BASE_URL is avoided because Vitest overwrites it with "/".
APP_URL="$APP_BASE_URL"
export CI=true
echo "APP_PORT: $APP_PORT (from $WORKING_FOLDER/.prepared_env)"
echo "APP_BASE_URL: $APP_BASE_URL"

banner 7 "Start the test DNS server and the app"
if curl -s -o /dev/null "$APP_URL/"; then
  echo "Error: something already answers on $APP_URL - stop it, or prepare with another APP_PORT."
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi
STAGED_TESTS_FOLDER="$WORKING_FOLDER/conformance_tests"
APP_PID=""
DNS_PID=""
# The links of the tests go to an empty folder of their own, removed on exit.
DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/shortee_data.XXXXXX")" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
export DATA_DIR
echo "DATA_DIR: $DATA_DIR"
cleanup() {
  if [ -n "$APP_PID" ]; then
    echo "Stopping app (pid $APP_PID)"
    pkill -P "$APP_PID" 2>/dev/null
    kill "$APP_PID" 2>/dev/null
    wait "$APP_PID" 2>/dev/null
  fi
  if [ -n "$DNS_PID" ]; then
    echo "Stopping test DNS server (pid $DNS_PID)"
    kill "$DNS_PID" 2>/dev/null
    wait "$DNS_PID" 2>/dev/null
  fi
  rm -rf "$STAGED_TESTS_FOLDER" "$WORKING_FOLDER/vitest.conformance.config.mjs" "$DATA_DIR" "$TEST_DNS_SCRIPT" "$TEST_DNS_PORT_FILE"
}
trap cleanup EXIT
# The app and the apps that tests start ask this local DNS server, so no test needs the internet.
# Its answers are the ones that the test reqs of shortee.plain list.
TEST_DNS_SCRIPT="$WORKING_FOLDER/test_dns_server.mjs"
TEST_DNS_PORT_FILE="$WORKING_FOLDER/.test_dns_port"
rm -f "$TEST_DNS_PORT_FILE"
cat > "$TEST_DNS_SCRIPT" <<'EOF'
import dgram from 'node:dgram';
import { renameSync, writeFileSync } from 'node:fs';

const TYPE_A = 1;
const TYPE_AAAA = 28;
const NOERROR = 0;
const SERVFAIL = 2;
const NXDOMAIN = 3;
const IPV4 = Buffer.from([192, 0, 2, 1]);
const IPV6 = Buffer.from('20010db8000000000000000000000001', 'hex');
const zone = {
  'example.com': { [TYPE_A]: IPV4 },
  'www.museudofado.pt': { [TYPE_A]: IPV4 },
  'ipv6.example': { [TYPE_AAAA]: IPV6 },
  'no-address.example': {},
};

const socket = dgram.createSocket('udp4');
socket.on('message', (query, peer) => {
  const labels = [];
  let offset = 12;
  while (query[offset]) {
    labels.push(query.toString('latin1', offset + 1, offset + 1 + query[offset]));
    offset += query[offset] + 1;
  }
  const name = labels.join('.').toLowerCase();
  const type = query.readUInt16BE(offset + 1);
  if (name === 'silent.example') return;

  const records = Object.hasOwn(zone, name) ? zone[name] : undefined;
  const address = records?.[type];
  const code = name === 'failing.example' ? SERVFAIL : records ? NOERROR : NXDOMAIN;
  const header = Buffer.alloc(12);
  query.copy(header, 0, 0, 2);
  header.writeUInt16BE(0x8180 | code, 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(address ? 1 : 0, 6);
  const parts = [header, query.subarray(12, offset + 5)];
  if (address) {
    const record = Buffer.alloc(12);
    record.writeUInt16BE(0xc00c, 0);
    record.writeUInt16BE(type, 2);
    record.writeUInt16BE(1, 4);
    record.writeUInt16BE(address.length, 10);
    parts.push(record, address);
  }
  socket.send(Buffer.concat(parts), peer.port, peer.address);
});
socket.bind(0, '127.0.0.1', () => {
  const portFile = process.argv[2];
  writeFileSync(`${portFile}.tmp`, String(socket.address().port));
  renameSync(`${portFile}.tmp`, portFile);
});
EOF
echo "+ node $TEST_DNS_SCRIPT $TEST_DNS_PORT_FILE"
node "$TEST_DNS_SCRIPT" "$TEST_DNS_PORT_FILE" &
DNS_PID=$!
for i in $(seq 1 100); do
  if [ -f "$TEST_DNS_PORT_FILE" ]; then break; fi
  if ! kill -0 "$DNS_PID" 2>/dev/null; then break; fi
  sleep 0.1
done
if [ ! -f "$TEST_DNS_PORT_FILE" ]; then
  echo "Error: the test DNS server did not start."
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi
export DNS_SERVER="127.0.0.1:$(cat "$TEST_DNS_PORT_FILE")"
echo "DNS_SERVER: $DNS_SERVER"
# The server is started with node directly, so the pid is the server itself and the kill reaches it.
echo "+ node dist/server.js (PORT=$PORT)"
node dist/server.js &
APP_PID=$!
for i in $(seq 1 60); do
  if curl -s -o /dev/null "$APP_URL/"; then break; fi
  if ! kill -0 "$APP_PID" 2>/dev/null; then break; fi
  sleep 0.5
done
if ! curl -s -o /dev/null "$APP_URL/"; then
  echo "Error: app did not start on $APP_URL (cwd $(pwd))"
  exit $UNRECOVERABLE_ERROR_EXIT_CODE
fi
echo "App answers on $APP_URL"

banner 8 "Run the conformance tests"
# Tests are copied next to node_modules so their imports (vitest, cheerio) resolve;
# the copy is removed on exit.
rm -rf "$STAGED_TESTS_FOLDER"
echo "+ cp -R $CONFORMANCE_TESTS_FOLDER/. $STAGED_TESTS_FOLDER"
mkdir -p "$STAGED_TESTS_FOLDER" && cp -R "$CONFORMANCE_TESTS_FOLDER"/. "$STAGED_TESTS_FOLDER" || exit $UNRECOVERABLE_ERROR_EXIT_CODE
cat > vitest.conformance.config.mjs <<EOF
export default {
  test: {
    root: '${WORKING_FOLDER}',
    include: ['conformance_tests/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 30000,
  },
};
EOF
CMD="pnpm exec vitest run --config $WORKING_FOLDER/vitest.conformance.config.mjs"
echo "+ $CMD (cwd $(pwd))"
output=$($CMD 2>&1)
exit_code=$?
echo "$output"
if echo "$output" | grep -q "No test files found"; then
  echo "Error: no conformance tests discovered in $CONFORMANCE_TESTS_FOLDER"
  exit 1
fi
echo
echo "Summary: activate-only; '$CMD' exited with $exit_code; tests $CONFORMANCE_TESTS_FOLDER; working folder $WORKING_FOLDER"
exit $exit_code
