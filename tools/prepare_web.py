#!/usr/bin/env python3
"""Render the Hub Amp-Temp web app (solar-monitor repo) into the APK's local web assets.

Usage:
    python3 tools/prepare_web.py /path/to/solar-monitor [output-dir]

The output directory becomes the APK assets root (passed to aapt2 with -A):
pages are served locally by LocalServer while /api/* is proxied to the server.
"""
import os
import re
import shutil
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

THEME = {
    "accent": "#0062ff",
    "accent_strong": "#004cc7",
    "accent_ink": "#ffffff",
}

# Every template that is shipped as a local page.
TEMPLATES = [
    "index.html",
    "login.html",
    "weather.html",
    "department.html",
    "inverter.html",
    "report.html",
    "data_editor.html",
]


def render_theme(text):
    """Replace the Jinja theme_vars placeholders with the fixed local defaults."""
    def sub(match):
        return THEME.get(match.group(1).strip(), "")
    return re.sub(r"\{\{\s*theme_vars\.(\w+)\s*\}\}", sub, text)


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    src = os.path.abspath(sys.argv[1])
    out = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.join(BASE, "web")

    templates = os.path.join(src, "templates")
    static = os.path.join(src, "static")
    if not os.path.isdir(templates) or not os.path.isdir(static):
        print("ERROR: %s me templates/ ya static/ nahi mila." % src)
        sys.exit(1)

    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(out)

    for name in TEMPLATES:
        path = os.path.join(templates, name)
        if not os.path.isfile(path):
            print("WARN: template missing:", name)
            continue
        with open(path, encoding="utf-8") as fh:
            html = render_theme(fh.read())
        with open(os.path.join(out, name), "w", encoding="utf-8") as fh:
            fh.write(html)
        print("rendered", name)

    shutil.copytree(static, os.path.join(out, "static"))

    # Local favicon / branding icon: the app's own splash artwork.
    appicon = os.path.join(BASE, "res", "drawable", "splash_logo.png")
    if os.path.isfile(appicon):
        shutil.copyfile(appicon, os.path.join(out, "appicon.png"))

    print("web assets ready:", out)


if __name__ == "__main__":
    main()
