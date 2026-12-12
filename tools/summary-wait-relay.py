"""Unix-only test relay for one disposable Core and the #430 Chrome witness."""
import asyncio
import json
from pathlib import Path
import sys


async def frame(reader):
    header = await reader.readexactly(4)
    size = int.from_bytes(header, 'big')
    if not 0 < size <= 8 * 1024 * 1024:
        raise ValueError('invalid Core IPC frame size')
    payload = await reader.readexactly(size)
    return header + payload, json.loads(payload)


async def forward(reader, writer):
    wire, value = await frame(reader)
    writer.write(wire)
    await writer.drain()
    return value


async def relay(data):
    root = Path.cwd()
    if data != root / 'data':
        raise ValueError('relay requires the disposable owner directory')
    endpoint = json.loads((data / 'endpoint.json').read_text())
    if endpoint['transport'] != 'unix':
        raise ValueError('this local witness requires a Unix owner socket')
    bridge = root / 'bridge-owner'
    bridge.mkdir(mode=0o700)
    # Studio sees only this private endpoint; the fixture's CLI writes directly to Core.
    sock = bridge / 'ipc'
    (bridge / 'endpoint.json').write_text(json.dumps({**endpoint, 'address': str(sock)}))
    pending = {}
    changed = asyncio.Condition()
    active = 0
    observing = False

    async def owner_connection(client, studio):
        nonlocal active
        core = None
        if active >= 32:
            studio.close()
            return
        active += 1
        operation = None
        try:
            owner, core = await asyncio.open_unix_connection(endpoint['address'])
            await forward(client, core)  # hello
            await forward(owner, studio)  # welcome
            request = await forward(client, core)
            args = request.get('args', {})
            if request['command'] == 'events.wait' and args.get('change_cursor') and args.get('timeout_ms', 0) > 0:
                operation = request['operation_id']
                received = asyncio.get_running_loop().create_future()
                async with changed:
                    pending[operation] = (args['change_cursor'], received)
                    changed.notify_all()
            # The one-request connection is also the cancellation boundary.
            response_task = asyncio.create_task(frame(owner))
            disconnect = asyncio.create_task(client.read(1))
            try:
                done, _ = await asyncio.wait((response_task, disconnect), return_when=asyncio.FIRST_COMPLETED)
                if response_task not in done:
                    return
                wire, response = response_task.result()
            finally:
                response_task.cancel()
                disconnect.cancel()
                await asyncio.gather(response_task, disconnect, return_exceptions=True)
            if operation is not None:
                result = response.get('result') or {}
                received.set_result({key: result.get(key) for key in ('status', 'change_cursor')})
                pending.pop(operation)
            studio.write(wire)
            await studio.drain()
        except (ConnectionError, asyncio.IncompleteReadError):
            pass  # Studio cancels ordinary reads by closing its socket.
        finally:
            active -= 1
            if operation is not None and pending.pop(operation, None):
                received.set_result(None)
            if core is not None:
                core.close()
            studio.close()

    async def witness(reader, writer):
        nonlocal observing
        if observing:
            writer.close()
            return
        observing = True
        try:
            cursor = json.loads(await reader.readline())
            async with changed:
                def matching():
                    return next((receipt for candidate, receipt in pending.values() if candidate == cursor), None)
                receipt = await changed.wait_for(matching)
            writer.write(b'"pending"\n')
            await writer.drain()
            result = await receipt
            writer.write(json.dumps(result).encode() + b'\n')
            await writer.drain()
        finally:
            observing = False
            writer.close()

    async with await asyncio.start_unix_server(owner_connection, str(sock)) as owner:
        async with await asyncio.start_unix_server(witness, str(root / 'wait')):
            print('ready', flush=True)
            await owner.serve_forever()


if __name__ == '__main__':
    asyncio.run(relay(Path(sys.argv[1])))
