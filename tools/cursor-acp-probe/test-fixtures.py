from pathlib import Path
ns={'__name__':'fixture'}; exec(Path(__file__).with_name('cursor-acp-initialize.py').read_text(encoding='utf-8'),ns)
sample=b'{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentCapabilities":{"loadSession":true},"authMethods":[{"id":"secret-marker"}]}}'
assert ns['response'](sample)=={'protocolVersion':1,'loadSessionAdvertised':True,'authMethodCount':1}
assert ns['validate_name']('./dist-package/cursor-agent')==('dist-package','cursor-agent')
for data in [b'{"jsonrpc":"2.0","id":true,"result":{"protocolVersion":1}}', b'{"jsonrpc":"2.0","id":1,"method":"session/request_permission","result":{"protocolVersion":1}}', b'{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":2}}']:
    try: ns['response'](data)
    except ValueError: pass
    else: raise AssertionError('bad receipt accepted')
for name in ['/etc/passwd','dist-package/../outside','dist-package/a:b','other/file','dist-package/a\\outside']:
    try: ns['validate_name'](name)
    except ValueError: pass
    else: raise AssertionError('bad filename accepted')
print('Fixture parser and metadata-boundary tests passed; no vendor binary launched.')
