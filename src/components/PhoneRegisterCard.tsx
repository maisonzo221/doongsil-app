// "내 전화번호 등록" 카드. 수친의 "연락처에서 찾기"는 상대가 등록해 둔 번호(profiles.phone_e164)와 내 연락처를 맞춰 보는 방식이라,
// Apple 로그인은 전화번호를 주지 않으므로 사용자가 한 번 직접 등록해야 친구들이 나를 찾을 수 있다.
// 등록하지 않은 사람에게 이 카드를 보여줘서 놓치지 않게 한다.
import React, { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { colors, fonts, radius, spacing } from '../theme';
import { updatePhoneNumber } from '../storage/auth';
import { toE164 } from '../utils/phone';
import { track } from '../services/analytics';

interface Props {
  /** 등록에 성공했을 때(E.164 형식 번호) */
  onSaved: (e164: string) => void;
}

export default function PhoneRegisterCard({ onSaved }: Props) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  async function save() {
    const e164 = toE164(draft);
    if (!e164 || e164.replace(/\D/g, '').length < 9) {
      Alert.alert('번호 확인', '전화번호를 다시 확인해주세요. 예: 010-1234-5678');
      return;
    }
    setSaving(true);
    try {
      await updatePhoneNumber(e164);
      track('phone_registered');
      onSaved(e164);
    } catch {
      Alert.alert('저장 실패', '이미 다른 계정에 등록된 번호이거나, 잠시 후 다시 시도해주세요.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>내 전화번호를 등록하면 친구가 나를 찾을 수 있어요</Text>
      <Text style={styles.hint}>
        친구 연락처에 저장된 내 번호와 맞춰서 찾아요. 번호는 검색에만 쓰이고 다른 사람에게 보이지 않아요.
      </Text>
      <View style={styles.row}>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder="010-1234-5678"
          placeholderTextColor={colors.textMuted}
          keyboardType="phone-pad"
          returnKeyType="done"
          onSubmitEditing={save}
        />
        <TouchableOpacity style={styles.btn} onPress={save} disabled={saving} accessibilityLabel="전화번호 등록">
          {saving ? <ActivityIndicator color={colors.white} size="small" /> : <Text style={styles.btnText}>등록</Text>}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.cardSoft,
    borderRadius: radius.md,
    padding: spacing.sm,
    marginHorizontal: spacing.sm,
    marginBottom: spacing.xs,
  },
  title: { fontFamily: fonts.semibold, color: colors.text, fontSize: 14 },
  hint: { fontFamily: fonts.regular, color: colors.textMuted, fontSize: 12, marginTop: 4, lineHeight: 17 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.xs },
  input: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 10,
    fontFamily: fonts.regular,
    color: colors.text,
    fontSize: 15,
  },
  btn: {
    backgroundColor: colors.primary,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 11,
    minWidth: 60,
    alignItems: 'center',
  },
  btnText: { fontFamily: fonts.semibold, color: colors.white, fontSize: 14 },
});
