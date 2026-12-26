// Reading the server's HTML pages. These packages' main entries import nothing from Node, so React Native can bundle them
// (htmlparser2's `WritableStream` entry can't be).

import { selectAll } from 'css-select';
import type { Document, Element } from 'domhandler';
import { getInnerHTML, innerText, textContent } from 'domutils';
import { parseDocument } from 'htmlparser2';

/** parse an HTML page or fragment for `select` */
export const parseHtml = (html: string): Document => parseDocument(html);

/** the elements below `root` that match a CSS selector, in document order; none without a `root` */
export const select = (root: Document | Element | undefined, selector: string): Element[] =>
  root ? selectAll(selector, root) : [];

/** the text of `nodes` together, trimmed */
export const textOf = (nodes: Document | Element | Element[]): string => textContent(nodes).trim();

/** the text of `nodes` together without scripts and styles, trimmed */
export const visibleTextOf = (nodes: Element[]): string => innerText(nodes).trim();

/**
 * The markup inside `element`, trimmed; `undefined` when missing or blank. Characters stay as they are (only `&`, `<`,
 * `>`, quotes and `&nbsp;` as entities) instead of `&#x4e2d;`. Not to be decoded again: that would turn text the page
 * escaped, such as `&lt;div&gt;`, into markup.
 */
export const innerHtmlOf = (element: Element | undefined): string | undefined =>
  (element && getInnerHTML(element, { encodeEntities: 'utf8' }).trim()) || undefined;
