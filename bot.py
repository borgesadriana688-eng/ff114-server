import asyncio
import hashlib
import os
import struct
import time

try:
    import aiohttp
except ImportError:
    print("ثبت aiohttp أولاً:")
    print("pip install aiohttp")
    raise SystemExit(1)

# ============================================================
# FFSigma Bot
# HTTP MajorLogin :3000
# TCP Gateway   :10300
# ============================================================

HOST = os.getenv("SERVER_HOST", "127.0.0.1")
LOGIN_PORT = 3000
TCP_PORT = 10300

OPEN_ID = os.getenv("OPEN_ID", "7efd7163ba73968772528c2bbedbcc03")

# HTTP AES-128-CBC
HTTP_KEY = b"Yg&tc%DEuh6%Zc^8"
HTTP_IV  = b"6oyZDr22E3ychjM%"

# TCP AES-128-CBC
TCP_KEY = bytes.fromhex("1860A234CF6F8B853DF690344BE791DD")
TCP_IV  = bytes.fromhex("02F5989EC026B2DFB24421AD1A9F908D")


# ============================================================
# AES
# ============================================================

def aes_encrypt(data, key, iv):
    try:
        from Crypto.Cipher import AES
    except ImportError:
        print("ثبت pycryptodome أولاً:")
        print("pip install pycryptodome")
        raise SystemExit(1)

    cipher = AES.new(key, AES.MODE_CBC, iv)

    pad = 16 - (len(data) % 16)
    data += bytes([pad]) * pad

    return cipher.encrypt(data)


def aes_decrypt(data, key, iv):
    from Crypto.Cipher import AES

    cipher = AES.new(key, AES.MODE_CBC, iv)
    plain = cipher.decrypt(data)

    if not plain:
        return plain

    pad = plain[-1]

    if 1 <= pad <= 16 and plain.endswith(bytes([pad]) * pad):
        plain = plain[:-pad]

    return plain


# ============================================================
# Protobuf helpers
# ============================================================

def varint(value):
    value = int(value)
    out = bytearray()

    while value >= 128:
        out.append((value & 0x7F) | 0x80)
        value >>= 7

    out.append(value)
    return bytes(out)


def field_varint(field, value):
    return varint((field << 3) | 0) + varint(value)


def field_string(field, value):
    data = str(value).encode()
    return (
        varint((field << 3) | 2)
        + varint(len(data))
        + data
    )


def read_varint(data, pos=0):
    value = 0
    shift = 0

    while pos < len(data):
        b = data[pos]
        pos += 1

        value |= (b & 0x7F) << shift

        if not (b & 0x80):
            return value, pos

        shift += 7

        if shift > 70:
            raise ValueError("invalid varint")

    raise ValueError("incomplete varint")


def parse_proto(data):
    """
    Generic protobuf parser.

    Returns:
        {
            field_number: [
                ("varint", value),
                ("bytes", bytes)
            ]
        }
    """

    fields = {}
    pos = 0

    while pos < len(data):

        key, pos = read_varint(data, pos)

        field = key >> 3
        wire = key & 7

        if field == 0:
            raise ValueError("invalid protobuf field")

        if wire == 0:

            value, pos = read_varint(data, pos)

            fields.setdefault(field, []).append(
                ("varint", value)
            )

        elif wire == 2:

            length, pos = read_varint(data, pos)

            end = pos + length

            if end > len(data):
                raise ValueError("invalid protobuf length")

            value = data[pos:end]
            pos = end

            fields.setdefault(field, []).append(
                ("bytes", value)
            )

        elif wire == 1:

            if pos + 8 > len(data):
                raise ValueError("invalid fixed64")

            value = data[pos:pos + 8]
            pos += 8

            fields.setdefault(field, []).append(
                ("fixed64", value)
            )

        elif wire == 5:

            if pos + 4 > len(data):
                raise ValueError("invalid fixed32")

            value = data[pos:pos + 4]
            pos += 4

            fields.setdefault(field, []).append(
                ("fixed32", value)
            )

        else:
            raise ValueError(
                f"unsupported protobuf wire type {wire}"
            )

    return fields


def get_first(fields, number):

    values = fields.get(number)

    if not values:
        return None

    return values[0][1]


def get_string(fields, number):

    value = get_first(fields, number)

    if isinstance(value, bytes):

        try:
            return value.decode()
        except UnicodeDecodeError:
            return None

    return value


# ============================================================
# LoginReq
# ============================================================

def make_login_req():

    return b"".join([
        field_string(7, "1.70.0"),
        field_string(8, "Android"),
        field_string(9, "Android"),

        field_string(19, "ffsigma-python-bot"),

        field_string(21, "en"),
        field_string(22, OPEN_ID),
        field_string(23, "guest"),

        field_string(24, "Android"),
        field_string(25, "FFSigmaPythonBot"),

        field_string(26, "ME"),
        field_string(27, "ME"),

        field_string(57, ""),
    ])


# ============================================================
# MajorLogin
# ============================================================

async def major_login():

    plain = make_login_req()

    encrypted = aes_encrypt(
        plain,
        HTTP_KEY,
        HTTP_IV
    )

    url = (
        f"http://{HOST}:{LOGIN_PORT}"
        "/MajorLogin"
    )

    print("[HTTP] POST", url)

    timeout = aiohttp.ClientTimeout(total=15)

    async with aiohttp.ClientSession(
        timeout=timeout
    ) as session:

        async with session.post(
            url,
            data=encrypted,
            headers={
                "Content-Type":
                    "application/octet-stream",
                "Connection": "close",
            },
        ) as response:

            body = await response.read()

            print(
                "[HTTP] status:",
                response.status
            )

            print(
                "[HTTP] response:",
                len(body),
                "bytes"
            )

            if response.status != 200:

                print(
                    "[HTTP] error:",
                    body[:500]
                )

                raise RuntimeError(
                    "MajorLogin failed"
                )

    fields = parse_proto(body)

    account_id = get_first(fields, 1)
    token = get_string(fields, 8)

    if account_id is not None:
        account_id = str(account_id)

    print(
        "[LOGIN] account_id:",
        account_id
    )

    if token:
        print(
            "[LOGIN] token: OK"
        )
    else:
        print(
            "[LOGIN] token: MISSING"
        )

    if not token:
        raise RuntimeError(
            "No token returned by MajorLogin"
        )

    return account_id, token


# ============================================================
# TCP AUTH
# ============================================================

def make_tcp_auth(token):

    encrypted = aes_encrypt(
        token.encode(),
        TCP_KEY,
        TCP_IV
    )

    return (
        bytes([1, 0])
        + struct.pack(">I", len(encrypted))
        + encrypted
    )


def make_heartbeat():

    # Cmd = 2
    # Region = 0

    return bytes([2, 0])


# ============================================================
# TCP frame parser
# ============================================================

class TCPParser:

    def __init__(self):

        self.buffer = bytearray()

    def feed(self, data):

        self.buffer.extend(data)

        frames = []

        while True:

            if len(self.buffer) < 1:
                break

            cmd = self.buffer[0]

            # INIT / heartbeat response
            if cmd == 2:

                del self.buffer[:1]

                frames.append(
                    (2, b"")
                )

                continue

            if len(self.buffer) < 5:
                break

            length = struct.unpack(
                ">I",
                self.buffer[1:5]
            )[0]

            if len(self.buffer) < 5 + length:
                break

            payload = bytes(
                self.buffer[5:5 + length]
            )

            del self.buffer[:5 + length]

            frames.append(
                (cmd, payload)
            )

        return frames


# ============================================================
# Recursive protobuf inspection
# ============================================================

def inspect_proto(data, depth=0, max_depth=5):

    if depth > max_depth:
        return

    try:
        fields = parse_proto(data)
    except Exception:
        return

    indent = "  " * depth

    for number, values in fields.items():

        for wire, value in values:

            if wire == "varint":

                print(
                    f"{indent}field {number}:"
                    f" varint={value}"
                )

            elif wire == "bytes":

                print(
                    f"{indent}field {number}:"
                    f" bytes={len(value)}"
                )

                # Try UTF-8
                try:
                    text = value.decode()

                    if text.isprintable():
                        print(
                            f"{indent}  text={text!r}"
                        )
                except Exception:
                    pass

                # Try nested protobuf
                if value:

                    try:

                        nested = parse_proto(value)

                        if nested:

                            inspect_proto(
                                value,
                                depth + 1,
                                max_depth
                            )

                    except Exception:
                        pass


# ============================================================
# Friend HTTP request
# ============================================================

def make_friend_request(adder, addee):

    # CSFriendReq
    #
    # uint64 adder = 1;
    # uint64 addee = 2;

    return b"".join([
        field_varint(1, int(adder)),
        field_varint(2, int(addee)),
    ])


async def confirm_friend(
    token,
    adder,
    addee
):

    plain = make_friend_request(
        adder,
        addee
    )

    encrypted = aes_encrypt(
        plain,
        HTTP_KEY,
        HTTP_IV
    )

    url = (
        f"http://{HOST}:{LOGIN_PORT}"
        "/ConfirmFriendRequest"
    )

    print(
        f"[FRIEND] accepting friend "
        f"{adder} -> {addee}"
    )

    timeout = aiohttp.ClientTimeout(total=10)

    async with aiohttp.ClientSession(
        timeout=timeout
    ) as session:

        async with session.post(
            url,
            data=encrypted,
            headers={
                "Content-Type":
                    "application/octet-stream",

                "Authorization":
                    f"Bearer {token}",

                "Connection": "close",
            },
        ) as response:

            body = await response.read()

            print(
                "[FRIEND] HTTP:",
                response.status,
                "response:",
                len(body),
                "bytes"
            )

            return response.status == 200


# ============================================================
# TCP Bot
# ============================================================

async def run_bot():

    print()
    print("================================")
    print("       FFSigma Python Bot")
    print("================================")
    print()

    print("[CONFIG] server:", HOST)
    print("[CONFIG] login :", LOGIN_PORT)
    print("[CONFIG] tcp   :", TCP_PORT)
    print("[CONFIG] open_id:", OPEN_ID)
    print()

    account_id, token = await major_login()

    print()
    print("[TCP] connecting...")

    reader, writer = await asyncio.open_connection(
        HOST,
        TCP_PORT
    )

    print("[TCP] connected")

    auth = make_tcp_auth(token)

    writer.write(auth)
    await writer.drain()

    print("[TCP] AUTH sent")

    parser = TCPParser()

    heartbeat_task = None

    async def heartbeat_loop():

        while True:

            await asyncio.sleep(8)

            try:

                writer.write(
                    make_heartbeat()
                )

                await writer.drain()

                print(
                    "[TCP] heartbeat"
                )

            except Exception:

                break

    heartbeat_task = asyncio.create_task(
        heartbeat_loop()
    )

    try:

        while True:

            data = await reader.read(65535)

            if not data:

                print(
                    "[TCP] connection closed"
                )

                break

            frames = parser.feed(data)

            for cmd, payload in frames:

                if cmd == 2:

                    print(
                        "[TCP] INIT/heartbeat response"
                    )

                    continue

                print(
                    f"[TCP] cmd={cmd} "
                    f"payload={len(payload)}B"
                )

                # ------------------------------------------------
                # FRIEND protocol
                # ------------------------------------------------

                if cmd == 5:

                    print(
                        "[FRIEND] payload HEX:",
                        payload.hex()
                    )

                    print(
                        "[FRIEND] attempting "
                        "protobuf decode..."
                    )

                    try:

                        inspect_proto(
                            payload
                        )

                    except Exception as e:

                        print(
                            "[FRIEND] decode error:",
                            e
                        )

                # ------------------------------------------------
                # Other protocols
                # ------------------------------------------------

                elif cmd == 3:

                    print(
                        "[MATCH] payload:",
                        len(payload),
                        "bytes"
                    )

                else:

                    print(
                        "[TCP] unknown protocol:",
                        cmd
                    )

    finally:

        if heartbeat_task:

            heartbeat_task.cancel()

        writer.close()

        try:
            await writer.wait_closed()
        except Exception:
            pass


# ============================================================
# Main
# ============================================================

async def main():

    try:

        await run_bot()

    except KeyboardInterrupt:

        print()
        print("[BOT] stopped")

    except Exception as e:

        print()
        print(
            "[BOT ERROR]",
            type(e).__name__,
            str(e)
        )


if __name__ == "__main__":
    asyncio.run(main())
