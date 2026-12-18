import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useFocusEffect } from 'expo-router';

import type { DateTimeValue } from '@/components/date-time-picker-modal';
import { getCurrentDateString, getCurrentTimeString } from '@/utils/datetime';

interface LiveTimestampBadgeProps {
  customDateTime: DateTimeValue | null;
  onPress: () => void;
}

/**
 * Isolated live timestamp badge so minute ticks only re-render this small badge
 * (and pause when blurred or when a custom date/time is set).
 */
export const LiveTimestampBadge = React.memo(function LiveTimestampBadge({
  customDateTime,
  onPress,
}: LiveTimestampBadgeProps) {
  const [nowLabel, setNowLabel] = useState(
    () => `${getCurrentDateString()} ${getCurrentTimeString().slice(0, 5)}`
  );
  const [focused, setFocused] = useState(true);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      setNowLabel(`${getCurrentDateString()} ${getCurrentTimeString().slice(0, 5)}`);
      return () => setFocused(false);
    }, [])
  );

  useEffect(() => {
    if (!focused || customDateTime !== null) return;

    const refresh = () => {
      setNowLabel(`${getCurrentDateString()} ${getCurrentTimeString().slice(0, 5)}`);
    };

    refresh();
    const timer = setInterval(refresh, 15_000);
    return () => clearInterval(timer);
  }, [focused, customDateTime]);

  const display = customDateTime
    ? `${customDateTime.date} ${customDateTime.time.slice(0, 5)}`
    : nowLabel;

  return (
    <Pressable
      style={[styles.badge, customDateTime && styles.badgeCustom]}
      onPress={onPress}>
      <Text style={[styles.text, customDateTime && styles.textCustom]}>{display} ▾</Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  badge: {
    backgroundColor: '#E9ECEF',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  badgeCustom: {
    backgroundColor: '#E7F1FF',
    borderWidth: 1,
    borderColor: '#007AFF',
  },
  text: {
    fontSize: 12,
    fontWeight: '700',
    color: '#495057',
  },
  textCustom: {
    color: '#007AFF',
  },
});
