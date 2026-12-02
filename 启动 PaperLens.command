#!/bin/bash
cd "$(dirname "$0")/app" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "未找到 Node.js，请先安装：https://nodejs.org/"
  read -r -p "按回车退出..."
  exit 1
fi
exec node server.mjs --open
