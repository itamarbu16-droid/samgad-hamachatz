"use client";
import Image from "next/image";
import TrackingTables from "./tracking-tables";
import {PdfReader} from "./pdf-reader";
import ArmonReference, { ArmonPdfLink } from "./armon-reference";
import { armonPdf } from "@/lib/armon-reference";
import {DocumentUploadJob,useDocumentUpload} from "./document-upload-provider";
import {useDocumentOrganizer} from "./document-organizer";
import { apiFetch } from "@/lib/offline";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Folder,
  FileText,
  Upload,
  Search,
  ChevronLeft,
  Plus,
  Download,
  CalendarDays,
  ArrowRight,
  X,
} from "lucide-react";
import {MAX_DOCUMENT_TOTAL_MIB,
  documentFolders,
  descendants,
  folderPath,
  documentExtensions,
  type DocumentSection,
  type DocumentFolder,
} from "@/lib/document-folders";
import {documentUploadError,prepareDocumentFiles,validateDocumentFiles,type DocumentUploadCache} from "@/lib/document-uploads";
import { Modal, Empty } from "./workspace-primitives";
import styles from "./document-library.module.css";
import { libraryTitleMatch } from "@/lib/library-title-search";

type Attachment = { id: string; filename: string; byteSize: number; contentType?: string };
const previewTypes = new Set(["application/pdf", "image/png", "image/jpeg"]);
export function DocumentAttachmentPreview({file}: {file: Attachment}) {
  if (!file.contentType || !previewTypes.has(file.contentType)) return null;
  const source = `/api/documents/files/${encodeURIComponent(file.id)}?preview=1`;
  return <section aria-label={`תצוגה מקדימה: ${file.filename}`} style={{width:"100%",marginBlock:16}}>
    {file.contentType === "application/pdf"
      ? <PdfReader key={file.id} source={source} filename={file.filename} />
      : <img src={source} alt={file.filename} style={{display:"block",maxWidth:"100%",maxHeight:"65vh",objectFit:"contain",marginInline:"auto"}} />}
    {file.contentType !== "application/pdf" && <a className="button secondary" href={source} target="_blank" rel="noopener noreferrer">פתיחה בחלון נפרד</a>}
  </section>;
}
type Entry = {
  id: string;
  title: string;
  folderId: string;
  preview: string;
  body?: string;
  creatorId: string;
  documentDate: string | null;
  version: number;
  attachments: Attachment[];
  updatedAt: string;
};
const date = (value: string) =>
  new Date(
    value.length === 10 ? value + "T12:00:00Z" : value,
  ).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" });
const size = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} מ״ב`
    : `${Math.ceil(bytes / 1024)} ק״ב`;
export default function DocumentLibrary({
  section,
  userId,
  role,
  editAll = false,
}: {
  section: DocumentSection;
  userId: string;
  role: string;
  editAll?: boolean;
}) {
  const {store:backgroundUpload,pendingDocuments}=useDocumentUpload();
  const [entries, setEntries] = useState<Entry[]>([]),
    [folder, setFolder] = useState<string | null>(null),
    [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<Entry | null>(null),
    [editing, setEditing] = useState(false),
    [creating, setCreating] = useState(false),
    [files, setFiles] = useState<File[]>([]);
  const [previewAttachmentId,setPreviewAttachmentId]=useState<string|null>(null);
  const [detailLoading,setDetailLoading]=useState(false);
  const detailRequest=useRef<AbortController|null>(null);
  useEffect(()=>()=>detailRequest.current?.abort(),[]);
  const previewFile=selected?.attachments.find(file=>file.id===previewAttachmentId&&file.contentType&&previewTypes.has(file.contentType))??(section==="library"?selected?.attachments.find(file=>file.contentType==="application/pdf"):undefined)??selected?.attachments.find(file=>file.contentType&&previewTypes.has(file.contentType));
  const uploadCache=useRef<DocumentUploadCache>(new Map());
  const [uploadProgress,setUploadProgress]=useState("");
  const [trackingVersion,setTrackingVersion]=useState(0);
  const [folders,setFolders]=useState<DocumentFolder[]>([...documentFolders]);
  const [creatingFolder,setCreatingFolder]=useState(false);
  const requests = useRef(new Map<string, string>());
  const manager = editAll || ["deputy", "staff", "company_commander"].includes(role),
    canWrite = manager || role === "contributor";
  const searchId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const searching = query.trim().length > 0;
  const shelf = section === "library";
  const rootName = section === "library" ? "ספרייה" : "סיכומי ישיבות וביקורות";
  const catalog = folders.filter((item) => item.section === section);
  const current = catalog.find((item) => item.id === folder);
  const trail:DocumentFolder[]=[];
  const seen=new Set<string>();
  let ancestor=current;
  while(ancestor&&!seen.has(ancestor.id)){
    seen.add(ancestor.id);trail.unshift(ancestor);
    ancestor=catalog.find(item=>item.id===ancestor?.parent);
  }
  const visibleFolders = catalog.filter((item) => item.parent === folder);
  const included = new Set<string>(catalog.map((item) => item.id));
  const visiblePending=pendingDocuments.filter(job=>included.has(job.draft.folderId)
    && (searching ? libraryTitleMatch(query, [job.draft.title, ...job.files.map(file=>file.name)]) : job.draft.folderId===folder)
    && !entries.some(entry=>entry.id===job.entryId));
  const visibleEntries = entries.filter(
    (entry) =>
      included.has(entry.folderId) && entry.folderId !== "trackers" &&
      (searching
        ? shelf
          ? libraryTitleMatch(query, [entry.title, ...entry.attachments.map(file=>file.filename)])
          : `${entry.title} ${entry.preview} ${entry.attachments.map(file=>file.filename).join(" ")}`.includes(query.trim())
        : entry.folderId === folder),
  );
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiFetch("/api/documents", { cache: "no-store" });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "המסמכים אינם זמינים");
      setEntries(value.entries);
      setFolders(value.folders);
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "שגיאה בטעינה");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const refresh=()=>{void load();setTrackingVersion(value=>value+1);};
    window.addEventListener('samgad:saved',refresh);
    return()=>window.removeEventListener('samgad:saved',refresh);
  }, [load]);
  useEffect(()=>{
    for(const job of pendingDocuments){
      if(job.entryId&&entries.some(entry=>entry.id===job.entryId))backgroundUpload.acknowledge(job.entryId);
    }
  },[entries,pendingDocuments,backgroundUpload]);
  const openedLink = useRef("");
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("entry");
    const entry = entries.find(row => row.id === id);
    if (entry && openedLink.current !== id) {
      openedLink.current = id!;
      setFolder(entry.folderId);
      void openEntry(entry);
    }
  }, [entries]);
  function openFolder(id: string | null) {
    setFolder(id);
    setQuery("");
    setNotice("");
  }
  async function openEntry(entry: Pick<Entry,'id'>, edit = false) {
    detailRequest.current?.abort();
    const request=new AbortController();detailRequest.current=request;
    const listed=entries.find(row=>row.id===entry.id);
    // A click on a saved file can open the authenticated embedded reader as
    // soon as its listed metadata is available; do not wait on a second call
    // to hydrate the optional text summary.
    const immediate=!edit&&listed?.attachments.some(file=>file.contentType&&previewTypes.has(file.contentType));
    setError("");setPreviewAttachmentId(null);
    if(immediate&&listed){setSelected(listed);setEditing(false);setFiles([]);setDetailLoading(true);}
    else setBusy(true);
    try {
      const response = await apiFetch(`/api/documents/${entry.id}`, {
        cache: "no-store",signal:request.signal,
      });
      if(request.signal.aborted)return;
      const value = await response.json();
      if(request.signal.aborted)return;
      if (!response.ok) {
        if(immediate&&[401,403,404].includes(response.status))setSelected(null);
        throw new Error(value.error || "המסמך אינו זמין");
      }
      setSelected(value.entry);
      setEditing(edit);
      setFiles([]);
    } catch (error) {
      if(!request.signal.aborted)setError(error instanceof Error ? error.message : "שגיאה בטעינה");
    } finally {
      if(!request.signal.aborted){setBusy(false);setDetailLoading(false);}
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const form = new FormData(event.currentTarget);
      if(!selected){
        const draft={title:String(form.get('title')),body:String(form.get('body')||''),folderId:String(form.get('folderId')),documentDate:form.get('documentDate')||null};
        backgroundUpload.start(draft,files,folderPath(draft.folderId,folders));
        setCreating(false);setEditing(false);setFiles([]);setFolder(draft.folderId);setQuery('');
        return;
      }
      const attachments=await prepareDocumentFiles(files,uploadCache.current,setUploadProgress);
      const body = {
        title: String(form.get("title")),
        body: String(form.get("body") || ""),
        folderId: String(form.get("folderId")),
        documentDate: form.get("documentDate") || null,
        attachments,
        ...(selected ? { version: selected.version } : {}),
      };
      const key = JSON.stringify(body);
      if (!selected && !requests.current.has(key))
        requests.current.set(key, crypto.randomUUID());
      const response = await apiFetch(
        selected ? `/api/documents/${selected.id}` : "/api/documents",
        {
          method: selected ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            selected
              ? body
              : { ...body, clientRequestId: requests.current.get(key) },
          ),
        },
      );
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "המסמך לא נשמר");
      requests.current.delete(key);
      uploadCache.current.clear();
      window.dispatchEvent(new Event("samgad:saved"));
      setSelected(null);
      setCreating(false);
      setEditing(false);
      setFiles([]);
      setFolder(body.folderId);
      setQuery("");
      await load();
      setTrackingVersion(value=>value+1);
      setNotice("המסמך נשמר בתיקייה");
    } catch (error) {
      setError(documentUploadError(error));
    } finally {
      setBusy(false);setUploadProgress("");
    }
  }
  const organizer = useDocumentOrganizer({folders,folder,section,canWrite,manager,editorContext:editAll||role==="deputy",userId,refresh:async()=>{await load();setTrackingVersion(value=>value+1);},navigate:openFolder,closeDocument:()=>{detailRequest.current?.abort();setDetailLoading(false);setSelected(null);setEditing(false);},edit:entry=>void openEntry(entry,true)});
  const modalOpen = creating || Boolean(selected);
  const editForm = creating || editing;
  const readingBook = shelf && !editForm && !!selected && previewFile?.contentType === 'application/pdf';
  const tracking = section === "library" && (()=>{let id=folder;const seen=new Set<string>();while(id&&!seen.has(id)){if(id==='trackers')return true;seen.add(id);id=catalog.find(f=>f.id===id)?.parent??null;}return false;})();
  const pendingCards=visiblePending.map(job=><article key={job.id} className="panel upload-job-card" aria-label="מסמך בהעלאה">
    <DocumentUploadJob job={job} store={backgroundUpload} showFiles/>
  </article>);
  return (
    <div className="document-workspace">
      {organizer.toolbar}
      {organizer.feedback}
      {organizer.dialogs}
      {tracking ? <div className={styles.tracking}>
        <p className={styles.trackingPath}>{[rootName,...trail.map(item=>item.name)].join(" / ")}</p>
        {pendingCards.length>0&&<div className="document-entry-list">{pendingCards}</div>}
        <TrackingTables key={folder} userId={userId} role={role} editAll={editAll}
        folderActions={organizer.folderAction} folderPress={organizer.folderPress} canContextFolder={organizer.canContextFolder} cutEntry={entry=>organizer.cutEntry({...entry,folderId:folder!})} refreshKey={trackingVersion}
        folderId={folder!} folders={catalog} navigate={id=>{openFolder(id);void load();}}
        foldersChanged={()=>void load()}
        back={() => {openFolder(null);void load();}}
        addFile={()=>{setCreating(true);setSelected(null);setFiles([]);setError('');uploadCache.current.clear();}}
        openFile={(id,edit)=>void openEntry({id},edit)} /></div> : <>
      {creatingFolder && <Modal title="הוספת תיקייה" close={()=>setCreatingFolder(false)}><form onSubmit={async event=>{
        event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setError('');
        try{const response=await apiFetch('/api/documents/folders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:form.get('name'),parent:form.get('parent')||null,section,clientRequestId:crypto.randomUUID()})});const result=await response.json();if(!response.ok)throw Error(result.error||'לא ניתן ליצור תיקייה');await load();setCreatingFolder(false);openFolder(result.folder.id);setNotice('התיקייה נוספה');window.dispatchEvent(new Event('samgad:saved'));}catch(error){setError(error instanceof Error?error.message:'לא ניתן ליצור תיקייה');}finally{setBusy(false);}
      }}><label>שם התיקייה<input name="name" required maxLength={120}/></label><label>בתוך תיקייה<select name="parent" defaultValue={folder||''}><option value="">{rootName} — תיקייה ראשית</option>{catalog.filter(item=>item.id!=='trackers').map(item=><option key={item.id} value={item.id}>{folderPath(item.id,folders)}</option>)}</select></label><button className="button primary" disabled={busy}>{busy?'שומר…':'יצירת תיקייה'}</button>{error&&<p role="alert">{error}</p>}</form></Modal>}

      <nav className={`document-breadcrumbs ${styles.breadcrumbs}`} aria-label="מיקום בספריית המסמכים">
        {current?<button onClick={() => openFolder(null)}>{rootName}</button>:<strong aria-current="page">{rootName}</strong>}
        {trail.map(item=><span key={item.id} className={styles.crumb}>
          <ChevronLeft size={15} aria-hidden="true"/>
          {item.id===current?.id?<strong aria-current="page">{item.name}</strong>:<button onClick={()=>openFolder(item.id)}>{item.name}</button>}
        </span>)}
      </nav>
      <div className={`document-toolbar ${styles.toolbar}`}>
        {(manager||canWrite)&&<div className={styles.actions}>
        {canWrite && (
          <button
            className="button primary"
            onClick={() => {
              setCreating(true);
              setSelected(null);
              setFiles([]);
            }}
          >
            <Plus size={17} />
            {section === "records" ? "הוספת סיכום" : "הוספת מסמך / קובץ"}
          </button>
        )}
        {manager && <button className="button secondary" onClick={()=>setCreatingFolder(true)}><Folder size={17}/>הוספת תיקייה</button>}
        </div>}
        <div className={styles.search} role="search" aria-label={shelf ? "חיפוש בכל הספרייה" : "חיפוש בסיכומי ישיבות וביקורות"}>
          <label htmlFor={searchId} className={styles.searchLabel}><Search size={20} aria-hidden="true" /></label>
          <input
            id={searchId}
            ref={searchInput}
            type="search"
            aria-label={shelf ? "חפשו כותרת או שם קובץ בכל הספרייה" : `חיפוש ב${rootName}`}
            value={query}
            maxLength={160}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={shelf ? "חיפוש לפי כותרת או שם קובץ" : "חיפוש במסמכים ובקבצים"}
          />
          {query && <button type="button" aria-label="ניקוי החיפוש" onClick={() => {setQuery("");searchInput.current?.focus();}}><X size={20} aria-hidden="true"/></button>}
        </div>
      </div>
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="rhythm-notice" role="status">
          {notice}
        </p>
      )}
      {!searching && section === "library" && current?.parent === null && current.name === "ארמו״ן" && <><ArmonPdfLink /><ArmonReference /></>}
      {!searching && (
        <div className="document-folder-grid">
          {visibleFolders.map((item) => {
            const children = descendants(item.id,folders),
              count = entries.filter((entry) =>
                children.includes(entry.folderId),
              ).length;
            return (
              <div className="document-folder-shell" key={item.id}>
              {organizer.folderAction(item)}
              <button
                className={"document-folder-card"+(organizer.canContextFolder(item)?" document-context-target":"")}
                {...organizer.folderPress(item)}
                onClick={() => openFolder(item.id)}
              >
                <Folder size={40} />
                <strong>{item.name}</strong>
                <span>{count === 1 ? "פריט אחד" : `${count} פריטים`}</span>
                {catalog.some((folder) => folder.parent === item.id) && (
                  <small>
                    {
                      catalog.filter((folder) => folder.parent === item.id)
                        .length
                    }{" "}
                    תיקיות משנה
                  </small>
                )}
              </button>
              </div>
            );
          })}
        </div>
      )}
      {current && !searching && (
        <button
          className="button secondary document-back"
          onClick={() => openFolder(current.parent)}
        >
          <ArrowRight size={16} />
          חזרה
        </button>
      )}
      {searching && !loading && <p className={styles.resultSummary} role="status">
        {visibleEntries.length === 1 ? "מסמך אחד נמצא" : `${visibleEntries.length} מסמכים נמצאו`}
      </p>}
      {pendingCards.length > 0 && <div className="document-entry-list">{pendingCards}</div>}
      <div className={shelf ? styles.shelf : "document-entry-list"} aria-busy={loading}>
        {visibleEntries.map((entry) => (
          <div className={shelf ? `document-entry-shell ${styles.shelfItem}` : "document-entry-shell"} key={entry.id}>
            <button
              type="button"
              className={(shelf ? styles.shelfLink : "panel document-entry")+(organizer.canContextEntry(entry)?" document-context-target":"")}
              {...organizer.entryPress(entry)}
              onClick={() => void openEntry(entry)}
              disabled={busy}
            >
              {shelf ? <>
                <span className={styles.coverStage} aria-hidden="true">
                  <span className={styles.book}>
                    <span className={styles.coverRule}/>
                    <Image src="/brand/605-icon-192.png" width={56} height={56} alt="" unoptimized />
                    <span className={styles.coverRule}/>
                  </span>
                </span>
                <span className={styles.shelfCaption}>
                  <strong dir="auto">{entry.title}</strong>
                  {searching && <small dir="auto">{folderPath(entry.folderId,folders)}</small>}
                  <small>{entry.attachments.length === 0 ? "מסמך טקסט" : entry.attachments.length === 1 ? "קובץ אחד" : `${entry.attachments.length} קבצים`}</small>
                </span>
              </> : <>
                <FileText size={26} aria-hidden="true" />
                <div>
                  <strong>{entry.title}</strong>
                  {searching && <small>{folderPath(entry.folderId,folders)}</small>}
                  {entry.preview && <p>{entry.preview}</p>}
                  <small>
                    {entry.documentDate
                      ? `תאריך: ${date(entry.documentDate)}`
                      : `עודכן: ${date(entry.updatedAt)}`}{" "}
                    · {entry.attachments.length} קבצים
                  </small>
                </div>
                <ChevronLeft size={18} aria-hidden="true" />
              </>}
            </button>
            {organizer.rowAction(entry)}
          </div>
        ))}
      </div>
      {!loading &&
        visibleEntries.length === 0 && visiblePending.length === 0 &&
        (searching || (current && visibleFolders.length === 0)) && (
          <Empty>
            {searching
              ? shelf ? "לא נמצא מסמך בכותרת או בשם קובץ התואמים לחיפוש." : "לא נמצאו מסמכים התואמים לחיפוש."
              : canWrite ? `התיקייה ריקה. להוספה, לחצו על ״${section==="records"?"הוספת סיכום":"הוספת מסמך / קובץ"}״.` : "התיקייה ריקה."}
          </Empty>
        )}
      {loading && <p role="status">טוענים את המסמכים…</p>}
      </>}
      {tracking && !modalOpen && error && <p className="error-banner" role="alert">{error}</p>}
      {tracking && notice && <p role="status">{notice}</p>}
      {modalOpen && (
        <Modal
          wide
          fullScreen={readingBook}
          title={
            editForm
              ? creating
                ? section === "records"
                  ? "הוספת סיכום ישיבה / ביקורת"
                  : tracking ? "הוספת קובץ למעקבים" : "הוספת מסמך לספרייה"
                : "עריכת מסמך"
              : selected!.title
          }
          close={() => {
            if(busy)return;
            detailRequest.current?.abort();setDetailLoading(false);
            setCreating(false);
            setSelected(null);
            setEditing(false);
            setFiles([]);
          }}
        >
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {readingBook && selected && previewFile ? (
            <div className={styles.bookReader}>
              <div className={styles.readerActions}>
                {selected.attachments.filter(f=>f.contentType==="application/pdf").length>1 && <div className={styles.readerParts} aria-label="חלקי הספר">
                  {selected.attachments.filter(f=>f.contentType==="application/pdf").map((f,i)=>(
                    <button type="button" key={f.id} title={f.filename} aria-label={`פתיחת ${f.filename} בתוך האפליקציה`} aria-pressed={f.id===previewFile.id} className={`button ${f.id===previewFile.id?"primary":"secondary"}`} onClick={()=>setPreviewAttachmentId(f.id)}>חלק {i+1}</button>
                  ))}
                </div>}
                <a className="document-icon-action" href={`/api/documents/files/${encodeURIComponent(previewFile.id)}`} download aria-label={`הורדת ${previewFile.filename}`} title="הורדה אופציונלית"><Download size={18} aria-hidden="true"/></a>
                {canWrite && (manager || selected.creatorId===userId) && !organizer.canContextEntry(selected) && <button type="button" className="button secondary" disabled={detailLoading} onClick={()=>organizer.showActions(selected)}>פעולות מסמך</button>}
              </div>
              <PdfReader key={previewFile.id} source={`/api/documents/files/${encodeURIComponent(previewFile.id)}?preview=1`} filename={previewFile.filename}/>
            </div>
          ) : editForm ? (
            <form onSubmit={save}>
              <label>
                כותרת
                <input
                  name="title"
                  required
                  minLength={2}
                  maxLength={160}
                  defaultValue={selected?.title}
                />
              </label>
              <div className="form-grid">
                <label>
                  תיקייה
                  <select
                    name="folderId"
                    required
                    defaultValue={selected?.folderId || folder || ""}
                  >
                    <option value="" disabled>
                      בחירת תיקייה
                    </option>
                    {catalog.map((item) => (
                      <option key={item.id} value={item.id}>
                        {folderPath(item.id,folders)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  תאריך הישיבה / הביקורת / המסמך
                  <input
                    type="date"
                    name="documentDate"
                    defaultValue={selected?.documentDate || ""}
                  />
                </label>
              </div>
              <label>
                טקסט / סיכום
                <textarea
                  name="body"
                  rows={10}
                  maxLength={100000}
                  defaultValue={selected?.body || ""}
                  placeholder="אפשר להדביק כאן את סיכום הישיבה או הביקורת"
                />
              </label>
              <label className="document-upload">
                <Upload size={19} />
                הוספת קבצים
                <input
                  type="file"
                  disabled={busy}
                  multiple
                  accept={Object.keys(documentExtensions)
                    .map((extension) => `.${extension}`)
                    .join(",")}
                  onChange={(event) => {
                    const selected = Array.from(event.target.files || []);
                    try {validateDocumentFiles(selected);setError("");setFiles(selected);uploadCache.current.clear();}
                    catch(error){setError(error instanceof Error?error.message:"הקבצים אינם תקינים");event.target.value="";setFiles([]);uploadCache.current.clear();}
                  }}
                />
                <small>
                  {!selected?.attachments.length && "בלי קובץ? אפשר להוסיף טקסט במקום. "}עד 5 קבצים ועד {MAX_DOCUMENT_TOTAL_MIB} מ״ב בסך הכול, גם בקובץ אחד.
                </small>
              </label>
              {files.map((file) => (
                <p className="document-filename" key={file.name}>
                  {file.name} · {size(file.size)}
                </p>
              ))}
              {selected?.attachments.length ? (
                <p className="muted">
                  הקבצים הקיימים יישמרו:{" "}
                  {selected.attachments.map((file) => file.filename).join(", ")}
                </p>
              ) : null}
              {uploadProgress&&<p role="status" aria-live="polite">{uploadProgress}</p>}
              <div className="modal-actions">
                <button className="button primary" disabled={busy}>
                  {busy ? "שומר…" : "שמירה בתיקייה"}
                </button>
              </div>
            </form>
          ) : (
            selected && (
              <>
                <p className="document-detail-meta">
                  {folderPath(selected.folderId,folders)}
                  <span><CalendarDays size={14} aria-hidden="true" />{" "}
                    {selected.documentDate ? date(selected.documentDate) : `עודכן: ${date(selected.updatedAt)}`}
                  </span>
                </p>
                
                <div className="document-attachments">
                  {selected.attachments.map((file) => (
                    <div key={file.id} className={styles.attachment}>
                      {selected.attachments.length > 1 && file.contentType && previewTypes.has(file.contentType) ? (
                        <button type="button" className={styles.attachmentTitle} onClick={()=>setPreviewAttachmentId(file.id)} aria-label={`פתיחת ${file.filename} בתוך האפליקציה`} aria-pressed={previewFile?.id===file.id}>
                          <FileText size={18} aria-hidden="true" />
                          <span dir="auto">{file.filename}<small>{size(file.byteSize)}</small></span>
                        </button>
                      ) : <span className={styles.attachmentTitle} dir="auto">{file.filename}<small>{size(file.byteSize)}</small></span>}
                      <a className="document-icon-action" href={`/api/documents/files/${encodeURIComponent(file.id)}`} download aria-label={`הורדת ${file.filename}`}>
                        <Download size={18} aria-hidden="true" />
                      </a>
                    </div>
                  ))}
                </div>
                {previewFile && <DocumentAttachmentPreview key={previewFile.id} file={previewFile} />}
                {section === "library" && selected.body?.trim() === `המסמך הרשמי באתר צה״ל:\n${armonPdf}`
                  ? <><ArmonPdfLink /><ArmonReference /></>
                  : selected.body && <div className="document-body">{selected.body}</div>}
                {detailLoading&&<p role="status">טוען את פרטי המסמך…</p>}
                {canWrite && (manager || selected.creatorId === userId) && (
                  <div className="modal-actions">
                    <button className="button secondary" disabled={detailLoading} onClick={()=>organizer.showActions(selected)}>פעולות נוספות · העברה / מחיקה</button>
                    <button
                      className="button primary"
                      disabled={detailLoading}
                      onClick={() => {
                        setEditing(true);
                        setFiles([]);
                      }}
                    >
                      עריכת סיכום / מסמך
                    </button>
                  </div>
                )}
              </>
            )
          )}
        </Modal>
      )}
    </div>
  );
}
