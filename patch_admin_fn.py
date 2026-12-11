import io, sys

p = r"C:\Users\sergey\Documents\MultiTool\HomeChats\Chat-13\supabase\functions\admin\index.ts"
s = io.open(p, encoding="utf-8").read()

old_chats = """  if (action === 'chats') {
    const chats = await rest('chats?select=id,is_group,title,created_at&order=created_at.desc');
    const members = await rest('chat_members?select=chat_id,profiles(display_name)');
    const counts = await rest('messages?select=chat_id');
    const byChat = new Map<string, string[]>();
    (members || []).forEach((m: Record<string, unknown>) => {
      const arr = byChat.get(String(m.chat_id)) || [];
      const prof = m.profiles as { display_name?: string } | null;
      if (prof && prof.display_name) arr.push(prof.display_name);
      byChat.set(String(m.chat_id), arr);
    });"""
new_chats = """  if (action === 'chats') {
    const chats = await rest('chats?select=id,type,title,created_at&order=created_at.desc');
    const members = await rest('chat_members?select=chat_id,user_id');
    const profs = await rest('profiles?select=id,display_name');
    const nameById = new Map<string, string>();
    (profs || []).forEach((p: Record<string, unknown>) => {
      nameById.set(String(p.id), String(p.display_name || ''));
    });
    const counts = await rest('messages?select=chat_id');
    const byChat = new Map<string, string[]>();
    (members || []).forEach((m: Record<string, unknown>) => {
      const arr = byChat.get(String(m.chat_id)) || [];
      const nm = nameById.get(String(m.user_id));
      if (nm) arr.push(nm);
      byChat.set(String(m.chat_id), arr);
    });"""
if old_chats not in s:
    print("НЕ НАЙДЕН блок chats"); sys.exit(1)
s = s.replace(old_chats, new_chats, 1)

old_msgs = """    const rows = await rest(
      'messages?chat_id=eq.' + cid +
      '&select=id,user_id,kind,text,media_url,duration,created_at,deleted,profiles(display_name)&order=id.desc&limit=200'
    );
    const list = (rows || []).reverse().map((m: Record<string, unknown>) => ({
      id: m.id,
      user_id: m.user_id,
      author: (m.profiles as { display_name?: string } | null)?.display_name || '—',"""
new_msgs = """    const rows = await rest(
      'messages?chat_id=eq.' + cid +
      '&select=id,user_id,kind,text,media_url,duration,created_at,deleted&order=id.desc&limit=200'
    );
    const profs = await rest('profiles?select=id,display_name');
    const nameById = new Map<string, string>();
    (profs || []).forEach((p: Record<string, unknown>) => {
      nameById.set(String(p.id), String(p.display_name || ''));
    });
    const list = (rows || []).reverse().map((m: Record<string, unknown>) => ({
      id: m.id,
      user_id: m.user_id,
      author: nameById.get(String(m.user_id)) || '—',"""
if old_msgs not in s:
    print("НЕ НАЙДЕН блок messages"); sys.exit(1)
s = s.replace(old_msgs, new_msgs, 1)

io.open(p, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
