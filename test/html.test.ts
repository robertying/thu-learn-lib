import { describe, expect, it } from 'vitest';

import { innerHtmlOf, parseHtml, select, textOf, visibleTextOf } from '../src/html.ts';

const inner = (html: string) => innerHtmlOf(select(parseHtml(`<div id="x">${html}</div>`), '#x')[0]);

describe('select', () => {
  const page = parseHtml('<div class="a"><p>1</p><div class="a"><p>2</p></div></div><p>3</p>');

  it('finds the elements below the root, in document order', () => {
    expect(select(page, 'p').map(textOf)).toEqual(['1', '2', '3']);
    const [outer] = select(page, '.a');
    expect(select(outer, 'p').map(textOf)).toEqual(['1', '2']);
    expect(select(outer, '.a')).toHaveLength(1);
  });

  it('finds nothing without a match or a root', () => {
    expect(select(page, 'form')).toEqual([]);
    expect(select(undefined, 'p')).toEqual([]);
  });

  it('decodes entities in attributes', () => {
    expect(select(parseHtml('<a href="/f?a=1&amp;b=%20">x</a>'), 'a')[0].attribs.href).toBe('/f?a=1&b=%20');
  });
});

describe('textOf and visibleTextOf', () => {
  const page = parseHtml(
    '<body> <p>中文 &lt;b&gt;</p><!-- c --><script>let s;</script><style>p{}</style><p>end</p> </body>',
  );

  it('joins and trims the text, with entities decoded and comments left out', () => {
    expect(textOf(page)).toBe('中文 <b>let s;p{}end');
    expect(textOf(select(page, 'p'))).toBe('中文 <b>end');
    expect(textOf([])).toBe('');
  });

  it('leaves out scripts and styles from the visible text', () => {
    expect(visibleTextOf(select(page, 'body'))).toBe('中文 <b>end');
  });
});

describe('innerHtmlOf', () => {
  it('keeps escaped text escaped and other characters as they are', () => {
    expect(inner('  <p title="&quot;引&quot;">use &lt;div&gt; &amp; 中文 😀&nbsp;</p>\n')).toBe(
      '<p title="&quot;引&quot;">use &lt;div&gt; &amp; 中文 😀&nbsp;</p>',
    );
  });

  it('does not nest what follows a void tag inside it', () => {
    expect(inner('a<br>b<br/>c<img src="/a.png"><input disabled>d')).toBe(
      'a<br>b<br>c<img src="/a.png"><input disabled>d',
    );
  });

  it('closes tags left open and keeps unknown ones', () => {
    expect(inner('<ul><li>1<li>2</ul><o:p>w</o:p><p>a<p>b')).toBe(
      '<ul><li>1</li><li>2</li></ul><o:p>w</o:p><p>a</p><p>b</p>',
    );
  });

  it.each([
    [
      "an editor's styles, quotes, and images",
      '<p style="font-family: &quot;Microsoft YaHei&quot;;"><strong>作业</strong>&ldquo;一&rdquo;&hellip;</p><p><img src="/b/x?id=1&amp;w=2" alt="a.png"/></p>',
      '<p style="font-family: &quot;Microsoft YaHei&quot;;"><strong>作业</strong>“一”…</p><p><img src="/b/x?id=1&amp;w=2" alt="a.png"></p>',
    ],
    [
      'text pasted from Word',
      '<p class=MsoNormal><!--[if gte mso 9]><xml><w:View>Normal</w:View></xml><![endif]--><span lang="EN-US">1.<span style="mso-spacerun:yes">&nbsp; </span></span>习题<o:p></o:p></p>',
      '<p class="MsoNormal"><!--[if gte mso 9]><xml><w:View>Normal</w:View></xml><![endif]--><span lang="EN-US">1.<span style="mso-spacerun:yes">&nbsp; </span></span>习题<o:p></o:p></p>',
    ],
    [
      'a table without closing tags',
      '<table border="1" cellspacing=0><tr><td width=50%>1<td>2<tr><td colspan=2>3</table>',
      '<table border="1" cellspacing="0"><tr><td width="50%">1</td><td>2</td></tr><tr><td colspan="2">3</td></tr></table>',
    ],
    [
      'nested lists without closing tags',
      '<ol><li>a<li>b<ul><li>c</ul></ol>',
      '<ol><li>a</li><li>b<ul><li>c</li></ul></li></ol>',
    ],
    [
      'code',
      '<pre><code>if (a &lt; b &amp;&amp; c) {\n\t#include &lt;stdio.h&gt;\n}</code></pre>',
      '<pre><code>if (a &lt; b &amp;&amp; c) {\n\t#include &lt;stdio.h&gt;\n}</code></pre>',
    ],
    ['unescaped comparisons', '当 x < 3 时，y > 5 & z', '当 x &lt; 3 时，y &gt; 5 &amp; z'],
    [
      'a link with a query',
      '<a href="https://a.example/?q=1&b=2&amp;copy=3" target="_blank">链接</a>',
      '<a href="https://a.example/?q=1&amp;b=2&amp;copy=3" target="_blank">链接</a>',
    ],
    ['stray closing tags', '</span>x</p>y</br>', 'x<p></p>y<br>'],
    [
      'a script and a style',
      '<script>var a = "<b>" && 1;</script><style>p > a { color: red }</style>',
      '<script>var a = "<b>" && 1;</script><style>p > a { color: red }</style>',
    ],
  ])('reads %s', (_, html, expected) => {
    expect(inner(html)).toBe(expected);
  });

  it('escapes the text of a textarea once', () => {
    expect(inner('<textarea>a &lt; b</textarea>')).toBe('<textarea>a &lt; b</textarea>');
  });

  it('returns undefined when missing or blank', () => {
    expect(innerHtmlOf(undefined)).toBeUndefined();
    expect(inner(' \n ')).toBeUndefined();
  });

  it('reads deeply nested markup', () => {
    const nested = '<b>'.repeat(20_000) + 'x' + '</b>'.repeat(20_000);
    expect(inner(nested)).toBe(nested);
  });
});
