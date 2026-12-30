"""Build the separate offline EE question picker from pinned local resources."""
import argparse
import base64
import hashlib
import html
import io
import json
from pathlib import Path
import re
import sys
import tarfile
import zipfile

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "vendor"
EXPECTED = "9a52704e0ae5b07aaacb8e4fed9f1658e8024694a078695ea45ac79dee4cefcb"
LIBRARY = ("wsd.py", "wsd_write.py", "eq2latex.py", "preview.py", "ee_local.py", "embedded_image.py", "embedded_gdi.py", "native_drawing.py",
           "wsd_document.py", "wsd_import.py", "handout_stage.py", "figure_wsd.py")


def b64(data):
    return base64.b64encode(data).decode("ascii")


def sha(text):
    return "'sha256-" + b64(hashlib.sha256(text.encode()).digest()) + "'"


def read(path):
    return path.read_text(encoding="utf-8")


def pack(files):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        for name, content in sorted(files.items()):
            archive.writestr(zipfile.ZipInfo(name), content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    return output.getvalue()


def bundle(runtime):
    content = runtime.read_bytes()
    if hashlib.sha256(content).hexdigest() != EXPECTED:
        raise ValueError("Expected the pinned pyodide-314.0.8.tgz package")
    names = ("pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "pyodide-lock.json", "python_stdlib.zip")
    with tarfile.open(fileobj=io.BytesIO(content), mode="r:gz") as archive:
        files = {n: archive.extractfile("package/" + n).read() for n in names}
    decoder = {"lib/" + name: (HERE / "lib" / name).read_bytes() for name in LIBRARY}
    decoder["lib/bridge.py"] = (HERE / "bridge.py").read_bytes()
    files["ee.zip"] = pack(decoder)
    return b64(pack(files))


def make(runtime):
    def font(m):
        return 'src:url(data:font/woff2;base64,'+b64((ASSETS/"katex/fonts"/m[1]).read_bytes())+') format("woff2")'
    css,num=re.subn(r'src:url\(fonts/([\w\-]+\.woff2)\)[^}]*',font,read(ASSETS/"katex/katex.min.css"))
    if num<10 or "url(fonts/" in css:
        raise ValueError("Missing fonts")
    css+="\n"+read(HERE/"picker.css")+"\n"+read(HERE/"wsd_select.css")+"\n"+read(HERE/"export_review.css")+"\n"+read(HERE/"lesson_prep.css")+"\n"+read(HERE/"list_recovery.css")
    page=read(HERE/"picker.html").replace("<!-- TEACHER_HELP -->",read(HERE/"teacher-help.html"))
    app=page+read(HERE/"list_recovery.html")+read(HERE/"assistant.html")+read(HERE/"wsd_select.html")
    figure_css=read(HERE/"figures/style.css")
    app+=read(HERE/"figures/view.html").replace("__FIGURE_STYLE__",figure_css)
    worker=read(ASSETS/"fflate.min.js")+"\n"+read(HERE/"worker.js")
    sys.path[:0]=[str(HERE),str(HERE/"lib")]
    import bridge
    sample=HERE/"examples"/"practice.qdb"
    demo_db=sample.read_bytes()
    tags=json.loads(read(HERE/"examples"/"practice.json"))
    rows=bridge.catalogue(sample)
    if len(rows)!=6:
        raise ValueError("Expected the six practice questions")
    for row,q in zip(rows,tags,strict=True):
        row["demo"]=q
    scripts=[read(ASSETS/"katex/katex.min.js"),"\n".join([
        '"use strict";',
        "const packedWorkerScript="+json.dumps(worker,ensure_ascii=False)+";",
        "const practiceRows="+json.dumps(rows,ensure_ascii=False,separators=(",",":"))+";",
        "const practiceData="+json.dumps(b64(demo_db))+";",
        read(HERE/"runtime.js"),read(HERE/"render.js"),read(HERE/"sources.js"),read(HERE/"library.js"),read(HERE/"personal_index.js"),read(HERE/"folder_batch.js"),read(HERE/"assistant.js"),read(HERE/"assistant-panel.js"),read(HERE/"wsd_select.js"),read(HERE/"export_review.js"),read(HERE/"lesson_prep.js"),read(HERE/"tag_batch.js"),read(HERE/"list_recovery.js"),
        read(HERE/"figures/drawing.js"),read(HERE/"figures/compare.js"),read(HERE/"figures/packet.js"),read(HERE/"figures/app.js"),read(HERE/"migration.js"),read(HERE/"self_check.js"),read(HERE/"picker.js"),
    ])]
    scripts=[re.sub(r"</script",r"<\\/script",s,flags=re.I).replace("\r\n","\n").replace("\r","\n") for s in scripts]
    policy=("default-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; connect-src https:; "
            "worker-src blob:; img-src data: blob:; font-src data:; style-src "+sha(css)+" "+sha(figure_css)+
            "; script-src blob: 'wasm-unsafe-eval' "+" ".join(map(sha,scripts))+";")
    notices="\n\n".join([read(HERE/"LICENSE"),read(ASSETS/"katex/LICENSE"),read(ASSETS/"KaTeX-fonts-OFL.txt"),read(ASSETS/"fflate.LICENSE"),
        "Pyodide 314.0.8 · MPL 2.0 · Unmodified runtime · Source https://github.com/pyodide/pyodide/tree/314.0.8",
        read(ASSETS/"Pyodide.txt"),"CPython 3.14.2",read(ASSETS/"CPython.txt")])
    data=('<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8">'
          '<meta name="viewport" content="width=device-width,initial-scale=1">'
          f'<meta http-equiv="Content-Security-Policy" content="{policy}">'
          f'<meta name="referrer" content="no-referrer"><title>EE 选题助手</title><style>{css}</style></head>\n'
          f'<body>{app}<template id="notices">{html.escape(notices)}</template>'
          '<script id="ee-runtime" type="application/octet-stream">'+bundle(runtime)+'</script>'
          +"".join("<script>"+s+"</script>\n" for s in scripts)+"</body></html>\n")
    if any(x in data for x in ("file:"+"/"*3,"localhost:",'src="https:',"127.0.0.1:")):
        raise ValueError("External dependency or private path")
    return data.encode()


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime",type=Path,required=True)
    parser.add_argument("--out",type=Path,required=True)
    opts=parser.parse_args()
    if opts.out.suffix.lower()!=".html":
        parser.error("Expected an HTML destination")
    content=make(opts.runtime)
    opts.out.write_bytes(content)
    print(opts.out.name,len(content),hashlib.sha256(content).hexdigest())
