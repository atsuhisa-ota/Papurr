#!/usr/bin/env python3
"""Builds Papurr.app (macOS), a small launcher that opens Papurr in a Chrome window of its own (no tabs, no address bar):
Chrome's app mode, `--app=chrome-extension://<id>/library.html`. It holds no data and no features: Papurr stays a Chrome extension.
The launcher is an AppleScript applet that stays open, so that its icon stays in the Dock. Opening it (or clicking its Dock icon)
brings the window that is open already to the front, and opens a new one only when there is none.
Used by the helper (action `make_app`, from Settings); also usable by hand: make_app.py [extension folder]."""
import hashlib, os, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
CHROME = "/Applications/Google Chrome.app"


def computed_id(extension_dir):
    """The ID Chrome gives an unpacked extension (from its folder path)."""
    digest = hashlib.sha256(extension_dir.encode("utf-8")).hexdigest()[:32]
    return "".join(chr(ord("a") + int(c, 16)) for c in digest)


def applescript(ext_id):
    base = "chrome-extension://" + ext_id + "/"
    shell = '"%s/Contents/MacOS/Google Chrome" --app=%slibrary.html?app=1 >/dev/null 2>&1 &' % (CHROME, base)
    return """on openPapurr()
    try
        if application "Google Chrome" is running then
            tell application "Google Chrome"
                repeat with w in windows
                    try
                        if (URL of active tab of w) starts with "%s" then
                            set index of w to 1
                            activate
                            return
                        end if
                    end try
                end repeat
            end tell
        end if
    end try
    do shell script "%s"
end openPapurr
on run
    openPapurr()
end run
on reopen
    openPapurr()
end reopen
on idle
    return 30
end idle
""" % (base, shell.replace('"', '\\"'))


def build(ext_id, icon_dir, dest=None):
    """Builds the app in `dest` (default: the user's Applications folder) and returns its path."""
    dest = dest or os.path.expanduser("~/Applications")
    os.makedirs(dest, exist_ok=True)
    app = os.path.join(dest, "Papurr.app")
    work = tempfile.mkdtemp()
    try:
        iconset = os.path.join(work, "Papurr.iconset")
        os.makedirs(iconset)
        for size, name in ((16, "icon_16x16.png"), (32, "icon_16x16@2x.png"), (32, "icon_32x32.png"), (128, "icon_32x32@2x.png"), (128, "icon_128x128.png")):
            subprocess.run(["sips", "-z", str(size), str(size), os.path.join(icon_dir, "icon-%d.png" % size), "--out", os.path.join(iconset, name)], check=True, capture_output=True)
        icns = os.path.join(work, "Papurr.icns")
        subprocess.run(["iconutil", "-c", "icns", iconset, "-o", icns], check=True, capture_output=True)
        source = os.path.join(work, "Papurr.applescript")
        open(source, "w", encoding="utf-8").write(applescript(ext_id))
        shutil.rmtree(app, ignore_errors=True)
        subprocess.run(["osacompile", "-s", "-o", app, source], check=True, capture_output=True)
        resources = os.path.join(app, "Contents", "Resources")
        if os.path.exists(os.path.join(resources, "Assets.car")):  # (the applet's default icon would win over ours)
            os.remove(os.path.join(resources, "Assets.car"))
        shutil.copy(icns, os.path.join(resources, "applet.icns"))
        plist = os.path.join(app, "Contents", "Info.plist")
        subprocess.run(["plutil", "-remove", "CFBundleIconName", plist], capture_output=True)
        subprocess.run(["plutil", "-replace", "CFBundleIconFile", "-string", "applet", plist], check=True, capture_output=True)
        subprocess.run(["plutil", "-replace", "CFBundleName", "-string", "Papurr", plist], check=True, capture_output=True)
        subprocess.run(["codesign", "--force", "--deep", "--sign", "-", app], capture_output=True)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return app


if __name__ == "__main__":
    extension = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(os.path.dirname(HERE), "extension")
    print("Built " + build(computed_id(extension), os.path.join(extension, "icons")))
