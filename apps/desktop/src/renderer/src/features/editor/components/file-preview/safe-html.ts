import DOMPurify from "dompurify";
import scrollbars from "@/assets/styles/scrollbars.css?raw";

// Parse inertly before the sandboxed frame exists. Do not pass through navigation,
// active controls, CSS imports, embedded documents or remote media.
export function staticDocument(source: string) {
  const template = document.createElement("template");
  template.innerHTML = source;
  const body = DOMPurify.sanitize(template.content, {
    ALLOWED_TAGS: [
      "article",
      "section",
      "header",
      "footer",
      "main",
      "aside",
      "div",
      "span",
      "small",
      "sup",
      "sub",
      "strong",
      "b",
      "em",
      "i",
      "s",
      "u",
      "mark",
      "pre",
      "code",
      "p",
      "br",
      "hr",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "blockquote",
      "ul",
      "ol",
      "li",
      "dl",
      "dt",
      "dd",
      "picture",
      "img",
      "figure",
      "figcaption",
      "table",
      "caption",
      "thead",
      "tfoot",
      "tbody",
      "th",
      "td",
      "tr",
      "details",
      "summary",
      "ruby",
      "rt",
      "rp",
      "del",
      "ins",
      "kbd",
      "time",
      "address",
      "center",
      "q"
    ],
    ALLOWED_ATTR: ["dir", "lang", "alt", "src", "colspan", "rowspan", "start", "style"],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true
  });
  for (const image of body.querySelectorAll("img")) {
    if (!/^data:image\/(?:gif|png|jpe?g|webp|avif);base64,/i.test(image.getAttribute("src") ?? ""))
      image.removeAttribute("src");
  }
  for (const styled of body.querySelectorAll("[style]")) {
    if (/url|image-set|@|\\|expression|position\s*:/i.test(styled.getAttribute("style")!))
      styled.removeAttribute("style");
  }
  const container = document.createElement("div");
  container.append(body);
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; object-src 'none'; frame-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <style>
    ${scrollbars}
    :root{color-scheme:light dark}body{box-sizing:border-box;margin:0 auto;padding:0 1rem 4rem;max-width:54rem;font:16px/1.65 system-ui;overflow-wrap:anywhere;color:light-dark(#3b3b3b,#ccc)}
    body>:first-child,section>:first-child,article>:first-child{margin-top:0}
    ::highlight(preview-match){background-color:#f6c444;color:#231b06}
    img,table{max-width:100%}img{height:auto}table{border-collapse:collapse}
    td,th{padding:.3em .7em;border:1px solid #9998}pre{white-space:pre-wrap}
    figure{margin:1em 0}blockquote{border-left:3px solid #9996;padding-left:1em}
    section+section,article+article{border-top:1px solid #9996;margin-top:2em;padding-top:1em}
    </style></head><body>${container.innerHTML}</body></html>`;
}
