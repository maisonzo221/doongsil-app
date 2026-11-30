// 수친(친구) / 수톡(채팅방) — Supabase 백엔드 연동.
// 로컬에는 아무것도 저장하지 않는다 (여러 기기/사용자 간에 실제로 연결되어야 하는 데이터라서).
import * as Contacts from 'expo-contacts';
import { supabase } from '../lib/supabase';
import { toE164 } from '../utils/phone';
import { containsProfanity } from '../utils/profanity';
import { getCurrentUser } from './auth';
import { track } from '../services/analytics';

export interface Friend {
  id: string;
  nicknameKo: string;
  nicknameEn: string;
  category?: string;
}

export interface MatchedContact extends Friend {
  contactName: string;
  phone: string;
}

export type RoomKind = 'sutok' | 'toktok';

export interface ChatGroup {
  id: string;
  name: string;
  inviteCode: string;
  createdAt: string;
  ownerId: string;
  roomKind: RoomKind;
}

export type ChatMessageType = 'text' | 'photo' | 'record_share';

export interface ChatMessage {
  id: string;
  groupId: string;
  senderId: string;
  type: ChatMessageType;
  text?: string;
  sharedSummary?: string;
  createdAt: string;
  /** 내가 보낸 임시 메시지가 실제 메시지로 바뀔 때 화면에서 같은 말풍선으로 유지하기 위한 키. */
  localKey?: string;
}

function displayName(p: { nickname_ko?: string | null; nickname_en?: string | null }): string {
  return p.nickname_ko || p.nickname_en || '알 수 없음';
}

// ---- 수친 ----

export async function getFriends(): Promise<Friend[]> {
  const me = await getCurrentUser();
  if (!me) return [];

  const { data, error } = await supabase
    .from('friendships')
    .select('category, profiles:profiles!friendships_friend_id_fkey(id, nickname_ko, nickname_en)')
    .eq('user_id', me.id);

  if (error || !data) return [];
  return (data as any[])
    .filter((row) => row.profiles)
    .map((row) => ({
      id: row.profiles.id,
      nicknameKo: row.profiles.nickname_ko,
      nicknameEn: row.profiles.nickname_en,
      category: row.category ?? undefined,
    }));
}

/** 특정 사용자와 이미 수친 사이인지 확인한다 (프로필 화면에서 평균 수영 데이터
 * 노출 여부, 수친 추가 버튼 노출 여부를 가르는 데 쓴다). */
export async function isFriend(targetId: string): Promise<boolean> {
  const me = await getCurrentUser();
  if (!me) return false;
  const { data } = await supabase
    .from('friendships')
    .select('friend_id')
    .eq('user_id', me.id)
    .eq('friend_id', targetId)
    .maybeSingle();
  return !!data;
}

/** 친구 하나를 내 기준으로 원하는 카테고리(예: "A수영장 수업")로 분류한다. */
export async function updateFriendCategory(friendId: string, category: string | null): Promise<void> {
  const me = await getCurrentUser();
  if (!me) return;
  await supabase
    .from('friendships')
    .update({ category })
    .eq('user_id', me.id)
    .eq('friend_id', friendId);
}

/** 기기 연락처 권한이 이미 허용된 상태에서, 연락처의 전화번호로 가입자를 찾는다. */
export async function findRegisteredContacts(): Promise<MatchedContact[]> {
  const { status } = await Contacts.getPermissionsAsync();
  if (status !== 'granted') return [];

  const { data } = await Contacts.getContactsAsync({
    fields: [Contacts.Fields.PhoneNumbers],
  });

  const phoneToName = new Map<string, string>();
  for (const contact of data) {
    for (const p of contact.phoneNumbers ?? []) {
      const e164 = p.number ? toE164(p.number) : null;
      if (e164) phoneToName.set(e164, contact.name ?? '이름 없음');
    }
  }
  if (phoneToName.size === 0) return [];

  const { data: matches, error } = await supabase.rpc('find_registered_contacts', {
    phones: Array.from(phoneToName.keys()),
  });
  // 조회 자체가 실패한 것(서버 오류·네트워크)은 "가입자가 없음"과 다르다 — 빈 목록으로 삼키지 않고 알려서 화면이 안내하게 한다.
  if (error) throw error;
  if (!matches) return [];

  return (matches as any[]).map((m) => ({
    id: m.id,
    nicknameKo: m.nickname_ko,
    nicknameEn: m.nickname_en,
    phone: m.phone_e164,
    contactName: phoneToName.get(m.phone_e164) ?? displayName(m),
  }));
}

export async function addFriendById(targetId: string): Promise<void> {
  // 전엔 이 호출이 실패해도(RPC 에러) 조용히 넘어가서, 화면에선 "추가 완료"라고 뜨는데
  // 실제론 friendships에 아무것도 안 쌓이는 버그가 있었다 — 반드시 에러를 던져서
  // 호출하는 쪽에서 진짜 실패를 알 수 있게 한다.
  const { error } = await supabase.rpc('add_mutual_friend', { target_id: targetId });
  if (error) throw error;
  track('friend_added');
}

export async function addFriendByInviteCode(
  code: string
): Promise<{ ok: boolean; nickname?: string }> {
  const { data, error } = await supabase.rpc('find_profile_by_invite_code', { code });
  if (error || !data || (data as any[]).length === 0) {
    return { ok: false };
  }
  const target = (data as any[])[0];
  await addFriendById(target.id);
  return { ok: true, nickname: displayName(target) };
}

// ---- 수톡 ----

export async function getGroups(kind: RoomKind): Promise<ChatGroup[]> {
  const { data, error } = await supabase
    .from('chat_groups')
    .select('id, name, invite_code, created_at, owner_id, room_kind')
    .eq('room_kind', kind)
    .order('created_at', { ascending: false });
  if (error || !data) return [];
  return data.map((g) => ({
    id: g.id,
    name: g.name,
    inviteCode: g.invite_code,
    createdAt: g.created_at,
    ownerId: g.owner_id,
    roomKind: g.room_kind,
  }));
}

/** id로 방 하나를 찾는다. RLS상 멤버만 읽을 수 있어서, 참여/생성 직후(이미 멤버가 된
 * 뒤)에만 쓴다 — 어느 kind인지 몰라도(딥링크로 코드만 들고 들어왔을 때) 조회 가능. */
export async function getGroupById(id: string): Promise<ChatGroup | null> {
  const { data, error } = await supabase
    .from('chat_groups')
    .select('id, name, invite_code, created_at, owner_id, room_kind')
    .eq('id', id)
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: data.id,
    name: data.name,
    inviteCode: data.invite_code,
    createdAt: data.created_at,
    ownerId: data.owner_id,
    roomKind: data.room_kind,
  };
}

/** 이미 방에 있는 사람이 수친을 바로 멤버로 초대한다 (초대 코드 입력 없이). */
export async function inviteMemberToGroup(groupId: string, userId: string): Promise<void> {
  const { error } = await supabase.rpc('invite_member_to_group', {
    target_group_id: groupId,
    target_user_id: userId,
  });
  if (error) throw error;
}

/** 방장이 멤버를 강퇴한다. 강퇴된 사람은 같은 초대 코드로 다시 못 들어온다. */
export async function kickMember(groupId: string, userId: string): Promise<void> {
  const { error } = await supabase.rpc('kick_member', {
    target_group_id: groupId,
    target_user_id: userId,
  });
  if (error) throw error;
}

/** 방장 권한을 다른 멤버에게 넘긴다. */
export async function transferOwnership(groupId: string, newOwnerId: string): Promise<void> {
  const { error } = await supabase.rpc('transfer_ownership', {
    target_group_id: groupId,
    new_owner_id: newOwnerId,
  });
  if (error) throw error;
}

/** 수톡방에서 나간다. (방장이 아니거나, 이미 방장을 넘긴 뒤에 쓴다) */
export async function leaveGroup(groupId: string): Promise<void> {
  const { error } = await supabase.rpc('leave_group', { target_group_id: groupId });
  if (error) throw error;
}

/** 방장이 위임 없이 그냥 나간다: 가장 먼저 들어온 멤버가 자동으로 방장이 되고, 혼자 남았으면 방이 사라진다.
 * 서버(migration_011)가 아직 이 동작을 모르는 옛 버전이면, 앱이 대신 자동 위임 후 나간다. */
export async function leaveGroupAsOwner(groupId: string, myId: string): Promise<void> {
  const { error } = await supabase.rpc('leave_group', { target_group_id: groupId });
  if (!error) return;
  if (!error.message?.includes('owner_must_transfer_first')) throw error;

  const members = await getGroupMembers(groupId);
  const successor = members.find((m) => m.id !== myId);
  if (!successor) throw new Error('sole_owner_needs_server_update');
  await transferOwnership(groupId, successor.id);
  await leaveGroup(groupId);
}

export async function createGroup(name: string, memberIds: string[], kind: RoomKind): Promise<string> {
  const { data, error } = await supabase.rpc('create_group_with_creator', {
    group_name: name,
    member_ids: memberIds,
    kind,
  });
  if (error || !data) throw error ?? new Error('failed to create group');
  return data as string;
}

export async function joinGroupByInviteCode(code: string): Promise<string> {
  const { data, error } = await supabase.rpc('join_group_by_invite_code', { code });
  if (error || !data) throw error ?? new Error('invalid_invite_code');
  return data as string;
}

export function inviteLinkFor(inviteCode: string): string {
  return `doongsil://invite/${inviteCode}`;
}

export async function getGroupMembers(groupId: string): Promise<Friend[]> {
  const { data, error } = await supabase
    .from('chat_group_members')
    .select('joined_at, profiles(id, nickname_ko, nickname_en)')
    .eq('group_id', groupId)
    .order('joined_at', { ascending: true });
  if (error || !data) return [];
  return (data as any[])
    .map((row) => row.profiles)
    .filter(Boolean)
    .map((p: any) => ({ id: p.id, nicknameKo: p.nickname_ko, nicknameEn: p.nickname_en }));
}

// ---- 방 검색 (수톡·톡톡) ----

export interface GroupMatch {
  /** 방 이름에 검색어가 들어 있다 */
  byName: boolean;
  /** 검색어가 이름에 들어 있는 멤버들 */
  memberNames: string[];
  /** 검색어가 들어 있는 대화 수 (차단한 사람의 메시지는 뺀다) */
  messageCount: number;
  /** 가장 최근에 검색어가 나온 대화 */
  snippet?: string;
}

/** LIKE 패턴의 특수문자(\ % _)를 글자 그대로 찾도록 막는다. */
function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * 내가 들어 있는 방(groups) 중에서 방 이름, 멤버 이름, 대화 내용에 검색어가 들어 있는 방을 찾는다.
 * 내용은 RLS로 내가 속한 방의 것만 읽힌다. 검색어와 맞는 방만 결과 맵에 들어간다.
 */
export async function searchGroups(
  groups: ChatGroup[],
  query: string,
  blocked: Set<string>
): Promise<Map<string, GroupMatch>> {
  const result = new Map<string, GroupMatch>();
  const q = query.trim();
  if (!q || groups.length === 0) return result;
  const lower = q.toLowerCase();
  const ids = groups.map((g) => g.id);
  const entry = (id: string): GroupMatch => {
    let m = result.get(id);
    if (!m) {
      m = { byName: false, memberNames: [], messageCount: 0 };
      result.set(id, m);
    }
    return m;
  };

  for (const g of groups) {
    if (g.name.toLowerCase().includes(lower)) entry(g.id).byName = true;
  }

  const [memberRes, messageRes] = await Promise.all([
    supabase
      .from('chat_group_members')
      .select('group_id, profiles(nickname_ko, nickname_en)')
      .in('group_id', ids),
    supabase
      .from('chat_messages')
      .select('group_id, sender_id, text, created_at')
      .in('group_id', ids)
      .eq('type', 'text')
      .ilike('text', `%${escapeLike(q)}%`)
      .order('created_at', { ascending: false })
      .limit(500),
  ]);

  for (const row of (memberRes.data ?? []) as any[]) {
    const p = row.profiles;
    if (!p) continue;
    const names = [p.nickname_ko, p.nickname_en].filter(Boolean) as string[];
    if (names.some((n) => n.toLowerCase().includes(lower))) {
      const m = entry(row.group_id);
      const shown = p.nickname_ko || p.nickname_en;
      if (!m.memberNames.includes(shown)) m.memberNames.push(shown);
    }
  }

  for (const row of (messageRes.data ?? []) as any[]) {
    if (blocked.has(row.sender_id) || !row.text) continue;
    const m = entry(row.group_id);
    m.messageCount += 1;
    if (!m.snippet) m.snippet = row.text; // 최신순이라 처음 나온 것이 가장 최근
  }
  return result;
}

// ---- 채팅 메시지 ----

export async function getMessages(groupId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('chat_messages')
    .select('id, group_id, sender_id, type, text, shared_summary, created_at')
    .eq('group_id', groupId)
    .order('created_at', { ascending: true });
  if (error || !data) return [];
  return data.map((m) => ({
    id: m.id,
    groupId: m.group_id,
    senderId: m.sender_id,
    type: m.type,
    text: m.text ?? undefined,
    sharedSummary: m.shared_summary ?? undefined,
    createdAt: m.created_at,
  }));
}

export class ProfanityBlockedError extends Error {}

export async function sendTextMessage(groupId: string, text: string): Promise<void> {
  if (containsProfanity(text)) {
    throw new ProfanityBlockedError('비속어가 포함되어 있어요.');
  }
  const me = await getCurrentUser();
  if (!me) return;
  const { error } = await supabase
    .from('chat_messages')
    .insert({ group_id: groupId, sender_id: me.id, type: 'text', text });
  if (error) {
    if (error.message?.includes('profanity_blocked')) {
      throw new ProfanityBlockedError('비속어가 포함되어 있어요.');
    }
    throw error;
  }
  track('message_sent');
}

export async function shareRecordToGroup(groupId: string, summary: string): Promise<void> {
  const me = await getCurrentUser();
  if (!me) return;
  await supabase.from('chat_messages').insert({
    group_id: groupId,
    sender_id: me.id,
    type: 'record_share',
    shared_summary: summary,
  });
}

// ---- 읽음 표시 (migration_012) ----
// 서버가 아직 이 기능을 모르는 옛 상태여도(SQL 미적용) 앱이 깨지지 않게, 실패하면 "읽음 정보 없음"으로 조용히 넘어간다.

/** 이 방을 여기까지 읽었다고 서버에 알린다. */
export async function markGroupRead(groupId: string): Promise<void> {
  try {
    await supabase.rpc('mark_group_read', { target_group_id: groupId });
  } catch {
    // 읽음 표시는 부가 기능이라 실패해도 대화에는 영향이 없다.
  }
}

/** 방별 안 읽은 메시지 수. 안 읽은 게 없는 방은 빠져 있다. */
export async function getUnreadCounts(): Promise<Record<string, number>> {
  try {
    const { data, error } = await supabase.rpc('get_unread_counts');
    if (error || !data) return {};
    const out: Record<string, number> = {};
    for (const row of data as { group_id: string; unread: number | string }[]) {
      const n = Number(row.unread);
      if (n > 0) out[row.group_id] = n;
    }
    return out;
  } catch {
    return {};
  }
}

export interface MemberReadState {
  userId: string;
  joinedAt: string;
  lastReadAt: string;
}

/** 멤버별로 "언제 들어왔고 어디까지 읽었는지". 말풍선 옆 안 읽은 사람 수를 계산하는 데 쓴다. */
export async function getMemberReadStates(groupId: string): Promise<MemberReadState[]> {
  try {
    const { data, error } = await supabase
      .from('chat_group_members')
      .select('user_id, joined_at, last_read_at')
      .eq('group_id', groupId);
    if (error || !data) return [];
    return (data as any[])
      .filter((r) => r.last_read_at)
      .map((r) => ({ userId: r.user_id, joinedAt: r.joined_at, lastReadAt: r.last_read_at }));
  } catch {
    return [];
  }
}

/** 이 방에서 누군가 읽은 위치가 바뀌면 알려준다. */
export function subscribeToReadStates(groupId: string, onChange: (state: MemberReadState) => void) {
  const channel = supabase
    .channel(`chat_reads:${groupId}`)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'chat_group_members', filter: `group_id=eq.${groupId}` },
      (payload) => {
        const r = payload.new as any;
        if (r?.user_id && r?.last_read_at) {
          onChange({ userId: r.user_id, joinedAt: r.joined_at, lastReadAt: r.last_read_at });
        }
      }
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

/** 내가 속한 어느 방이든 새 메시지가 오면 알려준다 (방 목록의 안 읽은 개수를 새로 고치는 용도). */
export function subscribeToAnyNewMessage(onInsert: () => void) {
  const channel = supabase
    .channel('chat_messages:any')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, () => onInsert())
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

/** 메시지 하나를 아직 안 읽은 사람 수 (카카오톡처럼). 보낸 사람과, 메시지가 올라온 뒤에 들어온 사람은 세지 않는다. */
export function unreadReaderCount(message: ChatMessage, readers: MemberReadState[]): number {
  const sent = Date.parse(message.createdAt);
  if (Number.isNaN(sent)) return 0;
  let n = 0;
  for (const r of readers) {
    if (r.userId === message.senderId) continue;
    if (Date.parse(r.joinedAt) > sent) continue;
    if (Date.parse(r.lastReadAt) < sent) n++;
  }
  return n;
}

export function subscribeToMessages(groupId: string, onInsert: (message: ChatMessage) => void) {
  const channel = supabase
    .channel(`chat_messages:${groupId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `group_id=eq.${groupId}` },
      (payload) => {
        const m = payload.new as any;
        onInsert({
          id: m.id,
          groupId: m.group_id,
          senderId: m.sender_id,
          type: m.type,
          text: m.text ?? undefined,
          sharedSummary: m.shared_summary ?? undefined,
          createdAt: m.created_at,
        });
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
