import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import type { ParsedBankSms } from '@/services/sms-parser';
import { formatMoney } from '@/utils/format';
import { formatInboxTimestamp, getSmsAvatarLabel } from '@/utils/sms-lookback';
import type { NativeSmsThread } from '../../../modules/finn-sms';

export interface EnrichedSmsThread {
  thread: NativeSmsThread;
  key: string;
  isRecognizedBank: boolean;
  bankBadge: string | null;
  previewSamples: Array<{ body: string; parsed: ParsedBankSms | null }>;
}

interface SmsThreadCardProps {
  item: EnrichedSmsThread;
  accountName: string;
  isBoundHere: boolean;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onBind: () => void;
}

export const SmsThreadCard = React.memo(function SmsThreadCard({
  item,
  accountName,
  isBoundHere,
  isExpanded,
  onToggleExpand,
  onBind,
}: SmsThreadCardProps) {
  const { thread, key, bankBadge, previewSamples } = item;
  const avatar = getSmsAvatarLabel(thread.address);

  return (
    <View style={[styles.threadCard, isBoundHere && styles.threadCardBound]}>
      <TouchableOpacity
        activeOpacity={0.75}
        style={styles.threadMainRow}
        onPress={onToggleExpand}>
        <View style={[styles.avatar, { backgroundColor: avatar.bg }]}>
          <Text style={[styles.avatarText, { color: avatar.fg }]}>{avatar.text}</Text>
        </View>

        <View style={styles.threadBodyCol}>
          <View style={styles.threadTitleRow}>
            <Text style={styles.senderName} numberOfLines={1}>
              {thread.address}
            </Text>
            <Text style={styles.timeText}>{formatInboxTimestamp(thread.latestDateMs)}</Text>
          </View>

          <View style={styles.badgesRow}>
            {bankBadge ? (
              <View style={styles.bankBadge}>
                <Text style={styles.bankBadgeText}>✓ {bankBadge}</Text>
              </View>
            ) : null}
            {isBoundHere ? (
              <View style={styles.boundBadge}>
                <Text style={styles.boundBadgeText}>Current</Text>
              </View>
            ) : null}
            <Text style={styles.msgCountText}>{thread.messageCount} msgs</Text>
          </View>

          <Text style={styles.snippetText} numberOfLines={2}>
            {thread.latestBody.replace(/\s+/g, ' ').trim()}
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.bindPill, isBoundHere && styles.bindPillActive]}
          onPress={(e) => {
            e.stopPropagation();
            onBind();
          }}>
          <Text style={[styles.bindPillText, isBoundHere && styles.bindPillTextActive]}>
            {isBoundHere ? 'Rescan' : 'Bind'}
          </Text>
        </TouchableOpacity>
      </TouchableOpacity>

      {isExpanded ? (
        <View style={styles.previewPane}>
          <Text style={styles.previewHeader}>Recent SMS in this thread</Text>
          {previewSamples.map(({ body, parsed }, idx) => (
            <View key={`${key}-msg-${idx}`} style={styles.smsBubbleWrap}>
              <View style={styles.smsBubble}>
                <Text style={styles.smsBubbleText}>{body.trim()}</Text>
              </View>
              {parsed ? (
                <Text style={styles.parsedChip}>
                  ✓ Extracted:{' '}
                  {parsed.kind === 'reversal'
                    ? 'Reversal (ignored)'
                    : `${parsed.direction === 'inflow' ? '+' : '-'}${formatMoney(parsed.amount)} ${parsed.currency}${parsed.merchant ? ` • ${parsed.merchant}` : ''}${parsed.remainingBalance !== null ? ` • Bal: ${formatMoney(parsed.remainingBalance)}` : ''}`}
                </Text>
              ) : null}
            </View>
          ))}

          <TouchableOpacity style={styles.confirmBindBtn} onPress={onBind}>
            <Text style={styles.confirmBindBtnText}>
              Bind &ldquo;{thread.address}&rdquo; to {accountName}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  threadCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    marginBottom: 10,
    overflow: 'hidden',
  },
  threadCardBound: {
    borderColor: '#007AFF',
    backgroundColor: '#F8FBFF',
  },
  threadMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 10,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 13,
    fontWeight: '800',
  },
  threadBodyCol: {
    flex: 1,
  },
  threadTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  senderName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
    flex: 1,
  },
  timeText: {
    fontSize: 11,
    color: '#868E96',
    fontWeight: '600',
  },
  badgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 3,
    marginBottom: 4,
  },
  bankBadge: {
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  bankBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#2E7D32',
  },
  boundBadge: {
    backgroundColor: '#E7F1FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  boundBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#007AFF',
  },
  msgCountText: {
    fontSize: 11,
    color: '#868E96',
  },
  snippetText: {
    fontSize: 12,
    color: '#495057',
    lineHeight: 16,
  },
  bindPill: {
    backgroundColor: '#007AFF',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  bindPillActive: {
    backgroundColor: '#E7F1FF',
    borderWidth: 1,
    borderColor: '#007AFF',
  },
  bindPillText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
  },
  bindPillTextActive: {
    color: '#007AFF',
  },
  previewPane: {
    borderTopWidth: 1,
    borderTopColor: '#F1F3F5',
    backgroundColor: '#F8F9FA',
    padding: 12,
    gap: 8,
  },
  previewHeader: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  smsBubbleWrap: {
    gap: 4,
  },
  smsBubble: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    padding: 10,
  },
  smsBubbleText: {
    fontSize: 12,
    color: '#212529',
    lineHeight: 17,
  },
  parsedChip: {
    fontSize: 11,
    fontWeight: '600',
    color: '#2E7D32',
    marginLeft: 4,
  },
  confirmBindBtn: {
    marginTop: 4,
    backgroundColor: '#007AFF',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  confirmBindBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
});
