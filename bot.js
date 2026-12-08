const crypto = require('crypto');
const net = require('net');

const HTTP_KEY = Buffer.from('Yg&tc%DEuh6%Zc^8', 'ascii');
const HTTP_IV  = Buffer.from('6oyZDr22E3ychjM%', 'ascii');

const TCP_KEY = Buffer.from('1860A234CF6F8B853DF690344BE791DD', 'hex');
const TCP_IV  = Buffer.from('02F5989EC026B2DFB24421AD1A9F908D', 'hex');

const HOST = process.env.SERVER_HOST || '127.0.0.1';
const LOGIN_PORT = 3000;
const TCP_PORT = 10300;

const OPEN_ID = process.env.OPEN_ID || 'guest-default';

function varint(n) {
    n = BigInt(n);
    const out = [];

    while (n >= 128n) {
        out.push(Number((n & 127n) | 128n));
        n >>= 7n;
    }

    out.push(Number(n));
    return Buffer.from(out);
}

function fieldVarint(field, value) {
    return Buffer.concat([
        varint((field << 3) | 0),
        varint(value)
    ]);
}

function fieldString(field, value) {
    const b = Buffer.from(String(value));

    return Buffer.concat([
        varint((field << 3) | 2),
        varint(b.length),
        b
    ]);
}

function fieldBytes(field, value) {
    return Buffer.concat([
        varint((field << 3) | 2),
        varint(value.length),
        value
    ]);
}

// LoginReq
function makeLoginReq() {
    return Buffer.concat([
        fieldString(7, '1.70.0'),
        fieldString(8, 'Android'),
        fieldString(9, 'Android'),
        fieldString(19, 'ffsigma-bot'),
        fieldString(21, 'en'),
        fieldString(22, OPEN_ID),
        fieldString(23, 'guest'),
        fieldString(24, 'Android'),
        fieldString(25, 'FFSigmaBot'),
        fieldString(26, 'ME'),
        fieldString(27, 'ME'),
        fieldString(57, ''),
    ]);
}

function aesEncrypt(buf, key, iv) {
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
    return Buffer.concat([
        cipher.update(buf),
        cipher.final()
    ]);
}

function aesDecrypt(buf, key, iv) {
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
    return Buffer.concat([
        decipher.update(buf),
        decipher.final()
    ]);
}

function readVarint(buf, offset) {
    let value = 0n;
    let shift = 0n;

    for (let i = offset; i < buf.length; i++) {
        const b = buf[i];

        value |= BigInt(b & 0x7f) << shift;

        if (!(b & 0x80)) {
            return {
                value,
                offset: i + 1
            };
        }

        shift += 7n;
    }

    throw new Error('Incomplete varint');
}

// Generic protobuf parser.
// Keeps repeated fields instead of overwriting them.
function readFields(buf) {
    const fields = {};

    let p = 0;

    while (p < buf.length) {
        const key = readVarint(buf, p);
        p = key.offset;

        const field = Number(key.value >> 3n);
        const wire = Number(key.value & 7n);

        if (wire === 0) {
            const v = readVarint(buf, p);
            p = v.offset;

            if (fields[field] === undefined) {
                fields[field] = v.value;
            } else if (Array.isArray(fields[field])) {
                fields[field].push(v.value);
            } else {
                fields[field] = [fields[field], v.value];
            }

        } else if (wire === 2) {
            const len = readVarint(buf, p);
            p = len.offset;

            const end = p + Number(len.value);

            if (end > buf.length) {
                throw new Error('Invalid protobuf length');
            }

            const value = buf.subarray(p, end);
            p = end;

            if (fields[field] === undefined) {
                fields[field] = value;
            } else if (Array.isArray(fields[field])) {
                fields[field].push(value);
            } else {
                fields[field] = [fields[field], value];
            }

        } else {
            throw new Error(`Unsupported protobuf wire type ${wire}`);
        }
    }

    return fields;
}

function firstValue(v) {
    if (Array.isArray(v)) return v[0];
    return v;
}

function uint64(v) {
    if (v === undefined || v === null) return null;

    try {
        return BigInt(v).toString();
    } catch {
        return null;
    }
}

// ------------------------------------------------------------------
// MajorLogin
// ------------------------------------------------------------------

async function login() {
    const loginReq = makeLoginReq();

    const encrypted = aesEncrypt(
        loginReq,
        HTTP_KEY,
        HTTP_IV
    );

    const response = await fetch(
        `http://${HOST}:${LOGIN_PORT}/MajorLogin`,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/octet-stream',
                'Connection': 'close'
            },
            body: encrypted
        }
    );

    const body = Buffer.from(await response.arrayBuffer());

    console.log('[HTTP] status:', response.status);
    console.log('[HTTP] response:', body.length, 'bytes');

    if (!response.ok) {
        console.log(body.toString());
        throw new Error('MajorLogin failed');
    }

    const fields = readFields(body);

    const accountId = fields[1] !== undefined
        ? uint64(fields[1])
        : null;

    const token = fields[8]
        ? firstValue(fields[8]).toString()
        : null;

    console.log('[LOGIN] account_id:', accountId);
    console.log('[LOGIN] token:', token);

    if (!token) {
        throw new Error('No token returned by MajorLogin');
    }

    return {
        accountId,
        token
    };
}

// ------------------------------------------------------------------
// ConfirmFriendRequest
// ------------------------------------------------------------------

async function confirmFriendRequest(token, accountId, friendId) {
    console.log(
        `[FRIEND] accepting request: ${friendId} -> ${accountId}`
    );

    // CSFriendReq
    //
    // uint64 adder = 1;
    // uint64 addee = 2;
    //
    const req = Buffer.concat([
        fieldVarint(1, friendId),
        fieldVarint(2, accountId)
    ]);

    const encrypted = aesEncrypt(
        req,
        HTTP_KEY,
        HTTP_IV
    );

    try {
        const response = await fetch(
            `http://${HOST}:${LOGIN_PORT}/ConfirmFriendRequest`,
            {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/octet-stream',
                    'Connection': 'close'
                },
                body: encrypted
            }
        );

        const body = Buffer.from(
            await response.arrayBuffer()
        );

        console.log(
            `[FRIEND] ConfirmFriendRequest HTTP ${response.status}, ${body.length}B`
        );

        if (!response.ok) {
            console.log(
                '[FRIEND] response:',
                body.toString()
            );
            return false;
        }

        console.log(
            `[FRIEND] accepted: ${friendId}`
        );

        return true;

    } catch (err) {
        console.log(
            '[FRIEND] confirm error:',
            err.message
        );

        return false;
    }
}

// ------------------------------------------------------------------
// TCP AUTH
// ------------------------------------------------------------------

function makeTcpAuth(token) {
    const encrypted = aesEncrypt(
        Buffer.from(token, 'utf8'),
        TCP_KEY,
        TCP_IV
    );

    const frame = Buffer.alloc(6 + encrypted.length);

    frame[0] = 1; // AUTH
    frame[1] = 0; // region

    frame.writeUInt32BE(
        encrypted.length,
        2
    );

    encrypted.copy(frame, 6);

    return frame;
}

// ------------------------------------------------------------------
// Friend notification decoder
// ------------------------------------------------------------------

function tryDecodeFriendRequest(buf) {
    /*
     * RelatedFriendRequestNtf:
     *
     * uint64 friend_id = 1;
     * int64  request_time = 2;
     * uint32 relation_type = 3;
     * bool   is_create = 4;
     */

    try {
        const f = readFields(buf);

        if (
            f[1] !== undefined &&
            f[2] !== undefined &&
            f[3] !== undefined &&
            f[4] !== undefined
        ) {
            const friendId = uint64(
                firstValue(f[1])
            );

            if (friendId) {
                return {
                    friendId,
                    requestTime: uint64(firstValue(f[2])),
                    relationType: Number(
                        firstValue(f[3])
                    ),
                    isCreate: Boolean(
                        Number(firstValue(f[4]))
                    )
                };
            }
        }
    } catch (_) {
        // Not this protobuf message.
    }

    return null;
}

// Recursively search nested protobuf messages.
// This handles GatewayPush/MessageNotify wrappers.
function findFriendRequest(buf, depth = 0) {
    if (depth > 5 || !Buffer.isBuffer(buf)) {
        return null;
    }

    const direct = tryDecodeFriendRequest(buf);

    if (direct) {
        return direct;
    }

    let fields;

    try {
        fields = readFields(buf);
    } catch {
        return null;
    }

    for (const value of Object.values(fields)) {
        const values = Array.isArray(value)
            ? value
            : [value];

        for (const item of values) {
            if (!Buffer.isBuffer(item)) {
                continue;
            }

            const found = findFriendRequest(
                item,
                depth + 1
            );

            if (found) {
                return found;
            }
        }
    }

    return null;
}

// ------------------------------------------------------------------
// TCP
// ------------------------------------------------------------------

function connectTcp(token, accountId) {
    return new Promise((resolve, reject) => {

        const socket = net.createConnection({
            host: HOST,
            port: TCP_PORT
        });

        let buffer = Buffer.alloc(0);

        socket.on('connect', () => {

            console.log('[TCP] connected');

            socket.write(
                makeTcpAuth(token)
            );

            console.log('[TCP] AUTH sent');
        });

        socket.on('data', data => {

            buffer = Buffer.concat([
                buffer,
                data
            ]);

            while (buffer.length >= 1) {

                const cmd = buffer[0];

                // Server INIT / heartbeat ACK
                if (cmd === 2) {

                    console.log(
                        '[TCP] INIT/heartbeat response'
                    );

                    buffer = buffer.subarray(1);
                    continue;
                }

                if (buffer.length < 5) {
                    return;
                }

                const len = buffer.readUInt32BE(1);

                if (buffer.length < 5 + len) {
                    return;
                }

                const payload =
                    buffer.subarray(
                        5,
                        5 + len
                    );

                console.log(
                    `[TCP] cmd=${cmd} payload=${payload.length}B`
                );

                // --------------------------------------------------
                // FRIEND protocol = 5
                // --------------------------------------------------

                if (cmd === 5) {
                console.log('[FRIEND] payload HEX:', payload.toString('hex'));
                               }

                    try {

                        // TCP application payloads are AES encrypted
                        // by the current Sigma framing.
                        const plain = aesDecrypt(
                            payload,
                            TCP_KEY,
                            TCP_IV
                        );

                        console.log(
                            `[FRIEND] decrypted=${plain.length}B`
                        );

                        const request =
                            findFriendRequest(plain);

                        if (request) {

                            console.log(
                                `[FRIEND] REQUEST_NTF friend_id=${request.friendId}`
                            );

                            confirmFriendRequest(
                                token,
                                accountId,
                                request.friendId
                            );

                        }

                    } catch (err) {

                        console.log(
                            '[FRIEND] decode error:',
                            err.message
                        );

                    }
                }

                buffer =
                    buffer.subarray(5 + len);
            }
        });

        socket.on('error', reject);

        socket.on('close', () => {
            console.log(
                '[TCP] connection closed'
            );
        });

        // Heartbeat every 8 seconds
        const heartbeat =
            setInterval(() => {

                if (socket.destroyed) {
                    clearInterval(heartbeat);
                    return;
                }

                socket.write(
                    Buffer.from([2, 0])
                );

                console.log(
                    '[TCP] heartbeat'
                );

            }, 8000);

        resolve(socket);
    });
}

// ------------------------------------------------------------------
// Start
// ------------------------------------------------------------------

(async () => {

    try {

        console.log('=== FFSigma Bot ===');

        console.log(
            'open_id:',
            OPEN_ID
        );

        console.log(
            'server:',
            HOST
        );

        const session = await login();

        await connectTcp(
            session.token,
            session.accountId
        );

    } catch (err) {

        console.error(
            '[BOT ERROR]',
            err
        );

        process.exit(1);
    }

})();
