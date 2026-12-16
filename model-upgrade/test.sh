#!/bin/sh
# Run model-specific tests on an isolated tree without editing the checkout.
set -eu
work=$(mktemp -d .model-tests.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
cp -R src server tests ./*.ts tsconfig.json package.json "$work/"
(
  cd "$work"
  sha256sum -c ../model-upgrade/before.sha256
  patch --batch --binary --forward -p1 --fuzz=0 < ../model-upgrade/source.patch
  sha256sum -c ../model-upgrade/after.sha256
  patch --batch --binary --forward -p1 --fuzz=0 < ../model-upgrade/tests.patch
  node --test tests/story-direction.test.cjs tests/image-quality.test.cjs
)
