#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export WINEPREFIX="$HOME/Library/Application Support/net.metaquotes.wine.metatrader5"
export WINEDEBUG=-all
editor="$WINEPREFIX/drive_c/Program Files/MetaTrader 5/MetaEditor64.exe"
wine="/Applications/MetaTrader 5.app/Contents/SharedSupport/wine/bin/wine"
test -f "$editor" && test -x "$wine" || { echo "MetaEditor unavailable"; exit 1; }
mkdir -p .tools
work=$(mktemp -d "$PWD/.tools/mac-build.XXXXXX")
cp services/mac-feed/GoldDemoFeed.mq5 "$work/"
winpath=$(printf 'Z:%s' "$work" | tr '/' '\\')
"$wine" "$editor" "/compile:$winpath\\GoldDemoFeed.mq5" "/log:$winpath\\compile.log" >/dev/null 2>&1 || :
test -f "$work/compile.log" || { echo "MetaEditor produced no log"; exit 1; }
iconv -f UTF-16 -t UTF-8 "$work/compile.log"
test -s "$work/GoldDemoFeed.ex5"
echo "$work"
