import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
const formatter = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' });
const weekday = new Intl.DateTimeFormat('ru', { weekday: 'short' });
const shortDate = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short' });
const dateKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
const fromKey = key => new Date(key + 'T12:00:00');
function addDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}
const monday = date => addDays(date, -((date.getDay() + 6) % 7));
async function api(path, method = 'GET', data) {
  const response = await fetch('/api/tasks' + path, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined
  });
  if (response.status === 401) {
    window.location.replace("/login");
    throw Error("Требуется вход");
  }
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}

const colors = { none: "Без цвета", blue: "Синий", green: "Зелёный", purple: "Фиолетовый", orange: "Оранжевый", red: "Красный" };

const minutes = value => {
  if (!value) return null;
  const [hours, mins] = value.split(':').map(Number);
  return hours * 60 + mins;
};
const clock = value => value == null ? '' : [Math.floor(value / 60) % 24, value % 60]
  .map(part => String(part).padStart(2, '0')).join(':');

function TaskEditor({ editor, close, save, remove, copy }) {
  const dialog = useRef(null);
  const [busy, setBusy] = useState(false);
  const [color, setColor] = useState(editor.task?.color ?? 'none');
  const [error, setError] = useState('');
  const editing = editor.mode === 'edit';
  const copying = editor.mode === 'copy';

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  async function submit(action) {
    setBusy(true);
    setError('');
    try {
      await action();
      close();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  return <dialog ref={dialog} onCancel={event => {
    event.preventDefault();
    if (!busy) close();
  }}>
    <form onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      submit(() => save({ title: fields.get('title'), day: fields.get('day'), color: fields.get('color'), start_min: minutes(fields.get('start')), end_min: fields.get('end') === '00:00' && fields.get('start') ? 1440 : minutes(fields.get('end')), done: editing && fields.has('done') }));
    }}>
      <h2>{editing ? 'Редактировать задачу' : copying ? 'Копировать задачу' : 'Новая задача'}</h2>
      <label>Название<input name="title" defaultValue={editor.task?.title ?? ''} autoFocus={!copying} maxLength={200} required disabled={busy}/></label>
      <label>Дата<input name="day" type="date" defaultValue={editor.day} autoFocus={copying} disabled={busy}/><small>Пустая дата оставит задачу в списке «Без даты».</small></label>
      <div className="time-fields">
        <label>Начало<input type="time" name="start" defaultValue={clock(editor.task?.start_min)} disabled={busy}/></label>
        <label>Окончание<input type="time" name="end" defaultValue={clock(editor.task?.end_min)} disabled={busy}/></label>
      </div>
      <label>Цвет<select name="color" value={color} onChange={event => setColor(event.target.value)} disabled={busy}>
        {Object.entries(colors).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select><span className="card color-preview" data-color={color}>Цвет карточки</span></label>
      {editing && <label className="task-completion"><input type="checkbox" name="done" defaultChecked={Boolean(editor.task.done)} disabled={busy}/> Выполнено</label>}
      <p id="form-error" role="alert">{error}</p>
      <div className="actions">
        {editing && <button type="button" className="danger" disabled={busy} onClick={() => {
          if (confirm('Удалить эту задачу?')) submit(remove);
        }}>Удалить</button>}
        {editing && <button type="button" disabled={busy} onClick={copy}>Копировать</button>}
        <button type="button" disabled={busy} onClick={close}>Отмена</button>
        <button className="primary" disabled={busy}>{copying ? 'Копировать' : 'Сохранить'}</button>
      </div>
    </form>
  </dialog>;
}

function InboxEntry({ reload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  return <form className="inbox-entry" onSubmit={async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const title = new FormData(form).get('title').trim();
    if (!title) {
      setError('Введите название задачи.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('', 'POST', { title, day: '', done: false });
      form.reset();
      reload();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }}>
    <div>
      <input name="title" aria-label="Новая задача без даты" placeholder="Название задачи"
        maxLength={200} required readOnly={busy}/>
      <button className="primary" disabled={busy}>Добавить в бэклог</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function MoveHandle({ task, update }) {
  const gesture = useRef(null);
  const [position, setPosition] = useState(null);

  useEffect(() => () => cancelAnimationFrame(gesture.current?.frame), []);

  function scrollAtEdge() {
    const current = gesture.current;
    if (!current) return;
    const { x, y } = current;
    const scroller = document.elementFromPoint(x, y)?.closest('.timeline-scroll');
    const bounds = scroller?.getBoundingClientRect();
    const header = scroller?.querySelector('.calendar-header:not(.mobile-hidden)')?.getBoundingClientRect();
    const canScrollGrid = bounds && y > (header?.bottom ?? bounds.top);
    if (y < 64) window.scrollBy(0, -12);
    else if (y > window.innerHeight - 64 && (!canScrollGrid || bounds.bottom > window.innerHeight)) {
      window.scrollBy(0, 12);
    } else if (canScrollGrid) {
      if (y < (header?.bottom ?? bounds.top) + 32) scroller.scrollTop -= 12;
      else if (y > bounds.bottom - 42) scroller.scrollTop += 12;
    }
    current.frame = requestAnimationFrame(scrollAtEdge);
  }

  function finish(event, commit) {
    const current = gesture.current;
    if (!current || event.pointerId !== current.id) return;
    cancelAnimationFrame(current.frame);
    gesture.current = null;
    setPosition(null);
    if (!commit || !current.moved) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-drop-day]');
    if (!target) return;
    const day = target.dataset.dropDay;
    if (target.classList.contains('timeline-lane')) {
      update(task, timelineSlot(task, day, event.clientY, target));
    } else if (day !== task.day || task.start_min != null) {
      update(task, { day, start_min: null, end_min: null });
    }
  }

  return <>
    <button type="button" className="move-handle" aria-label={'Перетащить: ' + task.title}
      onPointerDown={event => {
        if (event.pointerType === 'mouse' || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      }}
      onPointerMove={event => {
        const current = gesture.current;
        if (!current || current.id !== event.pointerId) return;
        if (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 6) return;
        current.x = event.clientX;
        current.y = event.clientY;
        if (!current.moved) {
          current.moved = true;
          current.frame = requestAnimationFrame(scrollAtEdge);
        }
        setPosition({ left: current.x, top: current.y });
      }}
      onPointerUp={event => finish(event, true)}
      onPointerCancel={event => finish(event, false)}
      onLostPointerCapture={event => finish(event, false)}>⠿</button>
    {position && createPortal(<span className="drag-preview" style={position} aria-hidden="true">{task.title}</span>, document.body)}
  </>;
}

function DayColumn({ date, today, tasks, open, update, drag, reload }) {
  const day = date ? dateKey(date) : "";
  return <section className={date ? 'all-day' : 'inbox'} data-drop-day={day}
    onDragOver={event => {
      if (drag.current && (drag.current.day !== day || drag.current.start_min != null)) event.preventDefault();
    }}
    onDrop={event => {
      event.preventDefault();
      const task = drag.current;
      drag.current = null;
      if (task && (task.day !== day || task.start_min != null)) update(task, { day, start_min: null, end_min: null });
    }}>
    {!date && <h2 aria-current={day === today ? 'date' : undefined}>{date ? weekday.format(date) + " · " + shortDate.format(date) : "Без даты"}</h2>}
    {!date && <InboxEntry reload={reload}/>}
    <ul>{tasks.map(task => <li key={task.id} data-color={task.color} className={task.done ? 'card done' : 'card'} draggable
      onDragStart={event => {
        drag.current = task;
        event.dataTransfer.setData('text/plain', String(task.id));
        event.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => { drag.current = null; }}>
      <input type="checkbox" checked={Boolean(task.done)} aria-label={'Отметить выполнение: ' + task.title}
        onChange={event => update(task, { done: event.target.checked })}/>
      <button className="task-title" onClick={() => open({ mode: 'edit', day, task })}>{task.start_min != null && <small className="task-time">{clock(task.start_min)}–{clock(task.end_min)}</small>}{task.title}</button>
      <MoveHandle task={task} update={update}/>
      {!date && <button className="copy" onClick={() => open({ mode: "edit", day: today, task })}>Назначить</button>}
      <button className="copy" title="Копировать на другую дату" aria-label={'Копировать на другую дату: ' + task.title}
        onClick={() => open({ mode: 'copy', day: day ? dateKey(addDays(date, 1)) : today, task })}>⧉</button>
    </li>)}</ul>
    {date && <button className="add" onClick={() => open({ mode: 'create', day })}>+ Добавить</button>}
  </section>;
}

const HOUR_HEIGHT = 64;
const GRID_HEIGHT = 24 * HOUR_HEIGHT;
const snapped = value => Math.round(value / 15) * 15;

function timelineSlot(task, day, clientY, lane) {
  const duration = task.start_min == null ? 60 : task.end_min - task.start_min;
  const y = clientY - lane.getBoundingClientRect().top - (task.offset ?? 0);
  const start = Math.max(0, Math.min(1440 - duration, snapped(y / HOUR_HEIGHT * 60)));
  return { day, start_min: start, end_min: start + duration };
}

function TimelineCard({ task, open, update, drag, lane }) {
  const [preview, setPreview] = useState(null);
  const resize = useRef(null);
  const end = preview ?? task.end_min;
  const height = (end - task.start_min) / 60 * HOUR_HEIGHT;
  return <article className={task.done ? 'card time-card done' : 'card time-card'} data-color={task.color}
    style={{ '--top': task.start_min / 60 * HOUR_HEIGHT + 'px', '--height': height + 'px' }}
    draggable onDragStart={event => {
      drag.current = { ...task, offset: Math.max(0, event.clientY - event.currentTarget.getBoundingClientRect().top) };
      event.dataTransfer.setData('text/plain', String(task.id));
      event.dataTransfer.effectAllowed = 'move';
    }} onDragEnd={() => { drag.current = null; }}>
    <button className="task-title" onClick={() => open({ mode: 'edit', day: task.day, task })}
      aria-label={task.title + ', ' + clock(task.start_min) + '–' + clock(end)}>
      <span>{clock(task.start_min)}–{clock(end)}</span> {task.title}
    </button>
    <MoveHandle task={task} update={update}/>
    <div className="resize-task" aria-hidden="true" onPointerDown={event => {
      event.preventDefault();
      event.stopPropagation();
      resize.current = { end, pointerY: event.clientY, laneTop: lane.current.getBoundingClientRect().top };
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={event => {
      if (resize.current === null) return;
      const { end, pointerY, laneTop } = resize.current;
      const delta = event.clientY - pointerY + laneTop - lane.current.getBoundingClientRect().top;
      const next = Math.min(1440, Math.max(task.start_min + 15, end + snapped(delta / HOUR_HEIGHT * 60)));
      resize.current.next = next;
      setPreview(next);
    }} onLostPointerCapture={() => {
      const updated = resize.current?.next ?? null;
      resize.current = null;
      setPreview(null);
      if (updated !== null && updated !== task.end_min) update(task, { end_min: updated });
    }} onPointerCancel={() => { resize.current = null; setPreview(null); }}/>
  </article>;
}

function TimelineDay({ day, tasks, open, update, drag, today, selected }) {
  const lane = useRef(null);
  return <div className={["timeline-day", day === today && "current-day", !selected && "mobile-hidden"].filter(Boolean).join(" ")}>
    <div ref={lane} className="timeline-lane" data-drop-day={day} onClick={event => {
      if (window.matchMedia("(max-width: 720px)").matches) createAt(event);
    }} onDoubleClick={event => {
      if (!window.matchMedia("(max-width: 720px)").matches) createAt(event);
    }} onDragOver={event => {
      if (drag.current) event.preventDefault();
    }} onDrop={event => {
      event.preventDefault();
      const task = drag.current;
      drag.current = null;
      if (task) update(task, timelineSlot(task, day, event.clientY, lane.current));
    }}>
      {tasks.map(task => <TimelineCard key={task.id} task={task} open={open} update={update} drag={drag} lane={lane}/>)}
    </div>
  </div>;

  function createAt(event) {
      if (event.target !== lane.current) return;
      const start = Math.min(1425, Math.max(0,
        snapped((event.clientY - lane.current.getBoundingClientRect().top) / HOUR_HEIGHT * 60)));
      open({ mode: 'create', day, task: { start_min: start, end_min: Math.min(1440, start + 60) } });
  }
}

function Timeline({ week, today, tasks, open, update, drag, selected, selectDay }) {
  const scroller = useRef(null);
  const dates = Array.from({ length: 7 }, (_, index) => addDays(week, index));
  useEffect(() => {
    const element = scroller.current;
    element.scrollTop = 8 * HOUR_HEIGHT;
    const current = element.querySelector('[aria-current="date"]');
    if (current && element.scrollWidth > element.clientWidth) {
      element.scrollLeft = Math.max(0, current.offsetLeft - element.querySelector('.calendar-corner').offsetWidth);
    }
  }, []);
  return <section className="timeline" aria-label="Недельный календарь">
    <nav className="mobile-days" aria-label="День недели">
      {dates.map(date => {
        const day = dateKey(date);
        return <button key={day} aria-pressed={day === selected} aria-label={formatter.format(date)} onClick={() => selectDay(day)}>
          <span>{weekday.format(date)}</span><strong>{date.getDate()}</strong>
        </button>;
      })}
    </nav>
    <div className="timeline-scroll" ref={scroller}>
      <div className="timeline-grid" style={{ '--hour': HOUR_HEIGHT + 'px', '--grid-height': GRID_HEIGHT + 'px' }}>
        <div className="calendar-corner">Весь день</div>
        {dates.map(date => {
          const day = dateKey(date);
          return <div key={day} className={["calendar-header", day === today && "current-day", day !== selected && "mobile-hidden"].filter(Boolean).join(" ")}
            aria-current={day === today ? 'date' : undefined}>
            <h2>{weekday.format(date)} · {shortDate.format(date)}</h2>
            <DayColumn date={date} today={today} tasks={tasks.filter(task => task.day === day && task.start_min == null)}
              open={open} update={update} drag={drag}/>
          </div>;
        })}
        <div className="timeline-hours">
          {Array.from({ length: 24 }, (_, hour) => <span key={hour}>{clock(hour * 60)}</span>)}
        </div>
        {dates.map(date => {
          const day = dateKey(date);
          return <TimelineDay key={day} day={day} today={today} selected={day === selected} tasks={tasks.filter(task => task.day === day && task.start_min != null)}
            open={open} update={update} drag={drag}/>;
        })}
      </div>
    </div>
  </section>;
}

function App() {
  const [start, setStart] = useState(() => dateKey(monday(new Date())));
  const [selectedDay, selectDay] = useState(() => dateKey(new Date()));
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('');
  const [editor, setEditor] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const drag = useRef(null);
  const week = fromKey(start);
  const end = dateKey(addDays(week, 6));
  const today = dateKey(new Date());
  const activeDay = selectedDay >= start && selectedDay <= end ? selectedDay : start;
  const tasks = data?.start === start ? data.tasks : [];
  const reload = () => setRefresh(value => value + 1);

  useEffect(() => {
    let active = true;
    setStatus('');
    api('?start=' + start + '&end=' + end).then(tasks => {
      if (active) setData({ start, tasks });
    }).catch(error => {
      if (active) setStatus(error.message);
    });
    function focus() { setRefresh(value => value + 1); }
    window.addEventListener('focus', focus);
    return () => {
      active = false;
      window.removeEventListener('focus', focus);
    };
  }, [start, end, refresh]);

  async function update(task, change) {
    try {
      await api('/' + task.id, 'PUT', { ...task, done: Boolean(task.done), ...change });
      reload();
    } catch (error) {
      setStatus(error.message);
    }
  }

  return <>
    <header className="top">
      <div className="brand"><img src="/icon-192.png" alt=""/> Моя неделя</div>
      <button className="primary" onClick={() => setEditor({ mode: 'create', day: activeDay })}>＋ Новая задача</button>
    </header>
    <main>
      <section className="toolbar" aria-label="Выбор недели">
        <div><h1>План на неделю</h1><p id="range">{formatter.formatRange(week, fromKey(end))}</p></div>
        <div className="nav">
          <button aria-label="Предыдущая неделя" onClick={() => setStart(dateKey(addDays(week, -7)))}>‹</button>
          <button onClick={() => { setStart(dateKey(monday(new Date()))); selectDay(today); }}>Сегодня</button>
          <button aria-label="Следующая неделя" onClick={() => setStart(dateKey(addDays(week, 7)))}>›</button>
        </div>
      </section>
      <p id="status" role="status">{status}</p>
      <DayColumn today={today} tasks={tasks.filter(task => !task.day)} reload={reload} open={setEditor} update={update} drag={drag}/>
      <Timeline week={week} today={today} selected={activeDay} selectDay={selectDay} tasks={tasks} open={setEditor} update={update} drag={drag}/>
    </main>
    {editor && <TaskEditor key={editor.mode} editor={editor} close={() => setEditor(null)}
      copy={() => setEditor({ ...editor, mode: 'copy', day: editor.day ? dateKey(addDays(fromKey(editor.day), 1)) : today })}
      save={async task => {
        if (editor.mode === 'edit') await api('/' + editor.task.id, 'PUT', task);
        else await api('', 'POST', task);
        if (task.day) {
          setStart(dateKey(monday(fromKey(task.day))));
          selectDay(task.day);
        }
        reload();
      }}
      remove={async () => {
        await api('/' + editor.task.id, 'DELETE');
        reload();
      }}/>}
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(console.error);









