#!/bin/bash
# 下载测试用论文（不随仓库分发）
set -e
cd "$(dirname "$0")"
mkdir -p assets
curl -L --fail -o assets/attention.pdf https://arxiv.org/pdf/1706.03762
curl -L --fail -o assets/resnet.pdf https://arxiv.org/pdf/1512.03385
echo "done: test/assets/"
