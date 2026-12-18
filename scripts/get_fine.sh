#!/usr/bin/env bash
# Download the FiNE-Patents dataset (Bosch Research, SIGIR 2026, data under CC BY 4.0) into data/cache.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/cache/fine-download
cd data/cache/fine-download
for i in 00 01 02 03; do
  curl -sL -o "packaged.tar.gz.part$i.bin" "https://github.com/boschresearch/fine-patents/raw/main/data/packaged.tar.gz.part$i.bin"
done
cat packaged.tar.gz.part*.bin > packaged.tar.gz
tar xzf packaged.tar.gz
rm -rf ../fine-packaged
mv data/packaged ../fine-packaged
cd .. && rm -rf fine-download
echo "FiNE-Patents ready in data/cache/fine-packaged ($(ls fine-packaged | wc -l) applications)"
