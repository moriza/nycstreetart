#!/bin/bash
# Starts a local web server for the source version and opens it in your browser.
# Close this Terminal window to stop the server.
cd "$(dirname "$0")"
PORT=8642
# re-index the art library so new PNGs in "art source/" show up
python3 tools/build_art_library.py
( sleep 1 && open "http://localhost:$PORT/" ) &
echo "Serving NYC Street at http://localhost:$PORT/  (close this window to stop)"
python3 -m http.server $PORT
