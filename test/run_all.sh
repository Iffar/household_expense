#!/usr/bin/env bash
# Runs every browser test against a fake Google backend. Only fake data is used.
set -e
cd "$(dirname "$0")/.."
for t in fake_google_test features_test archive_test onboard_test report_test; do
  echo "=== $t"
  python3 "test/$t.py"
done
echo "=== mobile"
python3 test/fake_google_test.py mobile
