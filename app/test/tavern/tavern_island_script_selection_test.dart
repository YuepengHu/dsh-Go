import 'dart:convert';
import 'dart:io';

import 'package:dsh_app/tavern/tavern_islands.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('islands load zod for computed and optional member access', () {
    for (final expression in [
      "z['string']().parse('ready')",
      "z?.string().parse('ready')",
      "z?.['string']().parse('ready')",
      "window['z'].string().parse('ready')",
      "self?.z.string().parse('ready')",
      "globalThis?.['z'].string().parse('ready')",
    ]) {
      expect(tavernIslandNeeds('zod', '<script>$expression</script>'), isTrue, reason: expression);
      expect(tavernIslandNeeds('YAML', '<script>$expression</script>'), isFalse, reason: expression);
    }
    expect(tavernIslandNeeds('zod', '''<button onclick="z['string']()">Read</button>'''), isTrue);
    expect(tavernIslandNeeds('zod', r"<script>row.z?.label; row.z['label']; $z['label']</script>"), isFalse);
    expect(tavernIslandNeeds('zod', "<script>chart.window?.z; chart.self['z']; chart.globalThis?.z</script>"), isFalse);
    expect(tavernIslandNeeds('zod', r'<script>self?.z$axis; globalThis?.z轴; window?.z_value</script>'), isFalse);
    expect(tavernIslandNeeds('zod', "<script>const z = [7]; show(z[index])</script>"), isFalse);
    expect(tavernIslandNeeds('zod', "<p>z?.string and window['z']</p>"), isFalse);
  });

  test('an unset island coordinate keeps its fallback when the page loads its scripts', () async {
    const code = "var z; label = z?.toFixed(2) ?? 'unset';";
    for (final example in [
      "<script>var x = 1, z; label = z?.string ? 'schema' : 'unset'</script>",
      "<script>var z;</script><button onclick='label = z?.toFixed(2)'>Read</button>",
      "<script>label = window?.z?.toFixed(2) ?? 'unset'</script>",
      "<script>window['z'] ??= 3; label = window?.z.toFixed(2)</script>",
    ]) {
      expect(tavernIslandNeeds('zod', example), isFalse, reason: example);
    }
    expect(tavernIslandNeeds('zod', '<input id="z" value="3"><script>label = z?.value</script>'), isFalse);
    expect(tavernIslandNeeds('zod', '''<form><input name="z"><button onclick="window['z'].string()">Read</button></form>'''), isTrue);
    expect(tavernIslandNeeds('zod', "<script>const axis='z'; window[axis] ??= 3; label=z?.toFixed(2)</script>"), isFalse);
    expect(tavernIslandNeeds('zod', "<script>label=typeof z==='undefined'?'unset':z?.toFixed(2)</script>"), isFalse);
    expect(tavernIslandNeeds('zod', "<script>((self['z'])?.string)().parse('ready')</script>"), isTrue);
    for (final expression in [
      "typeof z !== 'undefined' ? z?.string().parse('ready') : 'unset'",
      "('z' in window) ? window['z'].string().parse('ready') : 'unset'",
      "Object.hasOwn(self, 'z') ? (self?.z).string().parse('ready') : 'unset'",
      "window['z']?.string().parse('ready') ?? 'unset'",
    ]) {
      expect(tavernIslandNeeds('zod', '<script>label = $expression</script>'), isFalse, reason: expression);
    }
    expect(tavernIslandNeeds('zod', "<script>var z; Mvu.getMvuData()</script>"), isTrue);
    final selected = tavernIslandNeeds('zod', '<script>$code</script>');
    final zod = await File('assets/tavern/zod-4.6.7.min.js').readAsString();
    const check = '''
const vm = require('node:vm'), fs = require('node:fs');
const {selected, zod, code} = JSON.parse(fs.readFileSync(0, 'utf8'));
const page = vm.createContext({});
if (selected) vm.runInContext(zod, page);
vm.runInContext(code, page);
if (page.label !== 'unset') throw Error('coordinate label changed');
''';
    final node = await Process.start('node', ['-e', check]);
    final errors = node.stderr.transform(utf8.decoder).join();
    node.stdin.write(jsonEncode({'selected': selected, 'zod': zod, 'code': code}));
    await node.stdin.close();
    expect(await node.exitCode, 0, reason: await errors);
  });

  test('islands recognize schema calls in unquoted handlers and grouped results', () {
    for (final html in [
      '<button onclick=z?.string().parse(this.textContent)>Read</button>',
      "<script>const axis='z'; const schema=z?.string(); label=schema.parse('ready')</script>",
      "<script>label=(window['z']?.string()).parse('ready')</script>",
      "<script>const makeSchema=() => (window['z']?.string)(); label=makeSchema().parse('ready')</script>",
      "<script type='module'>const schema=(size=12/3) => (window['z']?.string)(); label=schema().parse('ready')</script>",
      "<script>const digits=/[0-9]+/; const make=()=> (window['z']?.string)(); label=make().parse('ready')</script>",
    ]) {
      expect(tavernIslandNeeds('zod', html), isTrue, reason: html);
    }
    expect(tavernIslandNeeds('zod', "<script>label=window['z']?.string()?.parse('ready') ?? 'unset'</script>"), isFalse);
    const guide = "<script type='text/plain'>const make=() => (window['z']?.string)()</script>";
    const card = "<script>const make=() => (window['z']?.string)(); label=make().parse('ready')</script>";
    expect(tavernIslandNeeds('zod', guide), isFalse);
    expect(tavernIslandNeeds('zod', '$guide$card'), isTrue);
    expect(tavernIslandNeeds('zod', '$card$guide'), isTrue);
    const ratioGuide = "<script type='text/x-example'>const ratio=18/count; const f=()=> (window['z']?.string)()</script>";
    const action = """<button onclick="const f=()=> (window['z']?.string)(); this.textContent=f().parse('ready')">Read</button>""";
    expect(tavernIslandNeeds('zod', '$ratioGuide$action'), isTrue);
    expect(tavernIslandNeeds('zod', '$action$ratioGuide'), isTrue);
    expect(tavernIslandNeeds('zod', "<script>const axis='z'; window[axis] ??= {string:()=>3}; label=window['z'].string()</script>"), isFalse);
  });

  test('optional factory arguments can be handled by another function', () {
    for (final example in [
      r"""const pattern=/https?:\/\//; var z;
          label=z?.string()?.parse('ready') ?? 'unset'""",
      r'''const pattern=/"/; var z;
          const aria="status"; label=z?.string()?.parse('ready') ?? 'unset' ''',
      "String(window['z']?.string()).toUpperCase()",
      "const read=()=>String(window['z']?.string()); label=read()",
      r'''const example="() => (window['z']?.string)()"; const ratio=16/9; label=example+" "+ratio''',
      "look((window['z']?.string())).text",
      "const key='z'; Object.keys(window).includes(key) ? z?.string().parse('ready') : 'unset'",
      "const url=`https://example.test/`; var z;\nlabel=z?.string()?.parse('ready') ?? 'unset'",
    ]) {
      expect(tavernIslandNeeds('zod', '<script>$example</script>'), isFalse, reason: example);
    }
    expect(tavernIslandNeeds('zod', "<script>label=((window['z']?.string())).parse('ready')</script>"), isTrue);
  });

  test('islands recognize quotes encoded in handlers and leave script text literal', () {
    for (final quote in ['&quot;', '&#34;', '&#x22;', '&apos;']) {
      expect(tavernIslandNeeds('zod', '<button onclick="z[${quote}string$quote]()">Read</button>'), isTrue);
    }
    expect(tavernIslandNeeds('zod', "<script>const hint = 'z[&quot;string&quot;]()';</script>"), isFalse);
    expect(tavernIslandNeeds('zod', '<pre>&lt;button onclick="z[&quot;string&quot;]()"&gt;</pre>'), isFalse);
  });
}
