import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeHtml, safeHref, htmlToText, decodeEntities } from '../src/domain/sanitize.js';

const S = sanitizeHtml;
// After sanitising, nothing that can run code may remain.
function assertInert(out) {
  assert.doesNotMatch(out, /<(?!\/?(p|br|b|strong|i|em|u|ul|ol|li|a)\b)/i, `unexpected tag in: ${out}`);
  assert.doesNotMatch(out, /\son\w+\s*=/i, `event handler in: ${out}`);
  assert.doesNotMatch(out, /javascript:|vbscript:|data:/i, `dangerous URL in: ${out}`);
  assert.doesNotMatch(out, /style=|class=|src=/i, `attribute in: ${out}`);
}

test('keeps basic email formatting', () => {
  assert.equal(S('<p>Hi <b>there</b>, <i>a</i> <u>b</u> <strong>c</strong> <em>d</em></p>'), '<p>Hi <b>there</b>, <i>a</i> <u>b</u> <strong>c</strong> <em>d</em></p>');
  assert.equal(S('<ul><li>one</li><li>two</li></ul><ol><li>x</li></ol>'), '<ul><li>one</li><li>two</li></ul><ol><li>x</li></ol>');
  assert.equal(S('a<br>b<br/>c<BR />d'), 'a<br>b<br>c<br>d');
});

test('keeps safe links and adds rel/target', () => {
  assert.equal(S('<a href="https://azisly.ai/x?a=1&amp;b=2">go</a>'), '<a href="https://azisly.ai/x?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">go</a>');
  assert.match(S('<a href="mailto:hello@example.com">mail</a>'), /href="mailto:hello@example.com"/);
});

const VECTORS = [
  '<script>alert(1)</script>',
  '<SCRIPT SRC=//x.example/x.js></SCRIPT>',
  '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)><circle/></svg>',
  '<svg><script>alert(1)</script></svg>',
  '<a href="javascript:alert(1)">x</a>',
  '<a href="JaVaScRiPt:alert(1)">x</a>',
  '<a href="jav&#x61;script:alert(1)">x</a>',
  '<a href="jav&#97;script:alert(1)">x</a>',
  '<a href="java&Tab;script:alert(1)">x</a>',
  '<a href="java\tscript:alert(1)">x</a>',
  '<a href=" javascript:alert(1)">x</a>',
  '<a href="javascript&colon;alert(1)">x</a>',
  '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>',
  '<a href="vbscript:msgbox(1)">x</a>',
  '<p onclick="alert(1)" style="background:url(javascript:alert(1))">x</p>',
  '<b onmouseover=alert(1)>x</b>',
  '<iframe src="https://evil.example"></iframe>',
  '<object data="x.swf"></object><embed src="x.swf">',
  '<style>body{background:url("javascript:alert(1)")}</style>',
  '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
  '<scr<script>ipt>alert(1)</script>',
  '<<script>script>alert(1)<</script>/script>',
  '<img/src=x/onerror=alert(1)>',
  '<a/href="javascript:alert(1)">x</a>',
  '<a href="https://ok.example" onclick="alert(1)">x</a>',
  '<details open ontoggle=alert(1)>',
  '<input autofocus onfocus=alert(1)>',
  '<body onload=alert(1)>',
  '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
  '<base href="javascript:alert(1)//">',
  '<form action="javascript:alert(1)"><button>x</button></form>',
  '<!--<img src=x onerror=alert(1)>-->',
  '<![CDATA[<img src=x onerror=alert(1)>]]>',
  '<a href="https://ok.example"><a href="javascript:alert(1)">nested</a></a>',
  '<p title="&quot;><script>alert(1)</script>">x</p>',
  '<a href=\'javascript:alert(1)\'>x</a>',
  '<template><img src=x onerror=alert(1)></template>',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
  '<textarea><img src=x onerror=alert(1)></textarea>',
  '<img src="x" onerror="alert(1)"',
];

test('removes every XSS vector in the list', () => {
  for (const v of VECTORS) assertInert(S(v));
});

test('text that looks like markup is escaped, not dropped', () => {
  assert.equal(S('1 < 2 and 3 > 2'), '1 &lt; 2 and 3 &gt; 2');
  assert.equal(S('Tom & Jerry'), 'Tom &amp; Jerry');
  assert.equal(S('&lt;b&gt; stays text'), '&lt;b&gt; stays text');
  assert.equal(S('<scr<script>ipt>alert(1)</script>'), 'ipt&gt;alert(1)', 'leftover is inert, escaped text');
});

test('script, style and similar tags lose their content too', () => {
  assert.equal(S('a<script>alert(1)</script>b'), 'ab');
  assert.equal(S('a<style>p{}</style>b'), 'ab');
  assert.equal(S('a<svg><text>t</text></svg>b'), 'ab');
  assert.equal(S('a<script>never closed'), 'a');
});

test('unknown tags are dropped but their text is kept', () => {
  assert.equal(S('<span style="color:red">red</span> <font>f</font>'), 'red f');
  assert.equal(S('<div>one</div><div>two</div>'), '<p>one</p><p>two</p>');
  assert.equal(S('<h1>Title</h1>'), '<p>Title</p>');
});

test('output is balanced and stray end tags are ignored', () => {
  assert.equal(S('<b>open <i>both'), '<b>open <i>both</i></b>');
  assert.equal(S('</b>x</p></ul>'), 'x');
  assert.equal(S('<b>a<i>b</b>c</i>'), '<b>a<i>b</i></b>c');
  assert.equal(S('<p>a<p>b</p></p>'), '<p>a<br>b</p>');
  assert.equal(S('<li>loose</li>'), '<br>loose');
});

test('placeholders survive sanitising', () => {
  assert.equal(S('<p>Hi {{Name}}, {{Passing Year}}</p>'), '<p>Hi {{Name}}, {{Passing Year}}</p>');
});

test('safeHref allows only http, https and mailto', () => {
  assert.equal(safeHref('https://a.example/x'), 'https://a.example/x');
  assert.equal(safeHref('HTTP://A.EXAMPLE'), 'HTTP://A.EXAMPLE');
  assert.equal(safeHref('mailto:a@example.com'), 'mailto:a@example.com');
  for (const bad of ['javascript:alert(1)', 'jav&#x09;ascript:x', ' javascript:x', 'data:text/html,x', '//evil.example', '/relative', 'ftp://x', '', undefined, 'https://x.example/"onmouseover="x'])
    assert.equal(safeHref(bad), null, String(bad));
});

test('htmlToText and decodeEntities', () => {
  assert.equal(htmlToText('<p>Hi&nbsp;<b>Asha</b></p><ul><li>a</li><li>b</li></ul><p>x<br>y &amp; z</p>'), 'Hi Asha\na\nb\n\nx\ny & z');
  assert.equal(decodeEntities('&#65;&#x42;&lt;&unknown;'), 'AB<&unknown;');
  assert.equal(htmlToText(''), '');
});
