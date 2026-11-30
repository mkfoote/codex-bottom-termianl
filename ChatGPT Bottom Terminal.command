#!/bin/zsh

launcher_dir=${0:A:h}
node_executable=$(command -v node)
if [[ -z "$node_executable" ]]; then
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node; do
    if [[ -x "$candidate" ]]; then
      node_executable=$candidate
      break
    fi
  done
fi
if [[ -z "$node_executable" ]]; then
  print -u2 'Node.js is required to run this launcher.'
  read '?Press Return to close. '
  exit 1
fi

while true; do
  "$node_executable" "$launcher_dir/bottom-terminal.mjs"
  result=$?
  if (( result == 0 )); then exit 0; fi
  if (( result != 2 )); then
    read '?Press Return to close. '
    exit "$result"
  fi
  read '?After quitting ChatGPT, press Return to launch. Press Ctrl+C to cancel. ' || exit 2
done
