import asyncio
import re
import urllib.request

import websockets


async def main():
    html = urllib.request.urlopen("http://127.0.0.1:19119/chat").read().decode()
    token = re.search(r'__HERMES_SESSION_TOKEN__="([^"]+)', html).group(1)
    for path in ("/api/events", "/api/pty"):
        try:
            async with websockets.connect(
                "ws://127.0.0.1:19119" + path + "?token=" + token,
                open_timeout=10,
            ):
                print(path, "OPEN")
        except Exception as exc:
            print(path, type(exc).__name__, str(exc)[:160])


asyncio.run(main())
