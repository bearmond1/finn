import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import {
  getCurrentDateString,
  getCurrentTimeString,
  getSystemTimezoneString,
  normalizeTimeString,
} from '@/db/repo';
import { isPrefilledZero } from '@/utils/format';
import { KeyboardSheetModal } from './keyboard-sheet-modal';
import { MagneticModalScrollView } from './magnetic-modal-scroll-view';
import { SheetHeader } from './ui/sheet-header';

export interface DateTimeValue {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM:SS
  timezone: string; // ±HH:MM
}

interface DateTimePickerModalProps {
  visible: boolean;
  date: string;
  time?: string | null;
  timezone?: string | null;
  title?: string;
  mode?: 'datetime' | 'date' | 'time';
  futurePresets?: boolean;
  showResetToNow?: boolean;
  onConfirm: (value: DateTimeValue) => void;
  onResetToNow?: () => void;
  onClose: () => void;
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (m) {
    return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

function formatDateParts(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseTimeParts(timeStr?: string | null): { hour: number; minute: number; second: number } {
  const norm = normalizeTimeString(timeStr);
  const [h, m, s] = norm.split(':').map(Number);
  return { hour: h || 0, minute: m || 0, second: s || 0 };
}

function buildCalendarCells(year: number, month: number): Array<number | null> {
  // month is 1-based; Monday = 0 .. Sunday = 6
  const firstDow = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function DateTimePickerModal({
  visible,
  date,
  time,
  timezone,
  title = 'Date & Time',
  mode = 'datetime',
  futurePresets = false,
  showResetToNow = false,
  onConfirm,
  onResetToNow,
  onClose,
}: DateTimePickerModalProps) {
  const [viewYear, setViewYear] = useState(2026);
  const [viewMonth, setViewMonth] = useState(1);
  const [selectedDate, setSelectedDate] = useState(date);
  const [hourStr, setHourStr] = useState('12');
  const [minuteStr, setMinuteStr] = useState('00');
  const [second, setSecond] = useState(0);
  const [tz, setTz] = useState(timezone || getSystemTimezoneString());
  const wasVisibleRef = useRef(false);

  // Sync incoming props into local picker state ONLY on the false -> true open transition,
  // so live clock ticks on the parent screen never wipe in-progress user edits.
  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!justOpened) return;

    const dp = parseDateParts(date || getCurrentDateString());
    const tp = parseTimeParts(time || getCurrentTimeString());
    setViewYear(dp.year);
    setViewMonth(dp.month);
    setSelectedDate(formatDateParts(dp.year, dp.month, dp.day));
    setHourStr(pad2(tp.hour));
    setMinuteStr(pad2(tp.minute));
    setSecond(tp.second);
    setTz(timezone || getSystemTimezoneString());
  }, [visible, date, time, timezone]);

  const todayStr = getCurrentDateString();
  const calendarCells = useMemo(
    () => buildCalendarCells(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const shiftMonth = (delta: number) => {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setViewYear(y);
    setViewMonth(m);
  };

  const applyPresetDate = (daysAgo: number, syncTimeNow = false) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    setViewYear(y);
    setViewMonth(m);
    setSelectedDate(formatDateParts(y, m, day));
    if (syncTimeNow) {
      setHourStr(pad2(d.getHours()));
      setMinuteStr(pad2(d.getMinutes()));
      setSecond(d.getSeconds());
      setTz(getSystemTimezoneString());
    }
  };

  const clampHour = (val: string) => {
    const n = parseInt(val.replace(/\D/g, ''), 10);
    if (!Number.isFinite(n)) return 0;
    return ((n % 24) + 24) % 24;
  };

  const clampMinute = (val: string) => {
    const n = parseInt(val.replace(/\D/g, ''), 10);
    if (!Number.isFinite(n)) return 0;
    return ((n % 60) + 60) % 60;
  };

  const stepHour = (delta: number) => {
    const next = ((clampHour(hourStr) + delta) % 24 + 24) % 24;
    setHourStr(pad2(next));
    setSecond(0);
  };

  const stepMinute = (delta: number) => {
    const currentMin = clampMinute(minuteStr);
    const total = currentMin + delta;
    if (total >= 60) {
      stepHour(1);
      setMinuteStr(pad2(total - 60));
    } else if (total < 0) {
      stepHour(-1);
      setMinuteStr(pad2(total + 60));
    } else {
      setMinuteStr(pad2(total));
    }
    setSecond(0);
  };

  const handleApply = () => {
    const h = clampHour(hourStr);
    const m = clampMinute(minuteStr);
    const finalTime = `${pad2(h)}:${pad2(m)}:${pad2(second)}`;
    onConfirm({
      date: selectedDate,
      time: finalTime,
      timezone: tz || getSystemTimezoneString(),
    });
    onClose();
  };

  return (
    <KeyboardSheetModal visible={visible} onClose={onClose} maxHeightRatio={0.88}>
      <SheetHeader
        title={title}
        rightAction={<Text style={styles.tzTag}>{tz}</Text>}
        onClose={onClose}
      />

      <MagneticModalScrollView>
        {mode !== 'time' && (
          <>
            {/* Quick Presets */}
            <View style={styles.presetRow}>
              {futurePresets ? (
                <>
                  <TouchableOpacity
                    style={styles.presetChip}
                    onPress={() => applyPresetDate(0, false)}>
                    <Text style={styles.presetText}>Today</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.presetChip}
                    onPress={() => applyPresetDate(-1, false)}>
                    <Text style={styles.presetText}>Tomorrow</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.presetChip}
                    onPress={() => applyPresetDate(-7, false)}>
                    <Text style={styles.presetText}>+1 Week</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  {mode === 'datetime' && (
                    <TouchableOpacity
                      style={styles.presetChip}
                      onPress={() => {
                        if (showResetToNow && onResetToNow) {
                          onResetToNow();
                          onClose();
                        } else {
                          applyPresetDate(0, true);
                        }
                      }}>
                      <Text style={styles.presetText}>Now</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.presetChip}
                    onPress={() => applyPresetDate(0, false)}>
                    <Text style={styles.presetText}>Today</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.presetChip}
                    onPress={() => applyPresetDate(1, false)}>
                    <Text style={styles.presetText}>Yesterday</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>

            {/* Calendar Month Navigation */}
            <View style={styles.monthBar}>
              <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(-1)}>
                <Text style={styles.navBtnText}>‹</Text>
              </TouchableOpacity>
              <Text style={styles.monthTitle}>
                {MONTHS[viewMonth - 1]} {viewYear}
              </Text>
              <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(1)}>
                <Text style={styles.navBtnText}>›</Text>
              </TouchableOpacity>
            </View>

            {/* Weekday Headers */}
            <View style={styles.weekRow}>
              {WEEKDAYS.map((wd) => (
                <Text key={wd} style={styles.weekLabel}>
                  {wd}
                </Text>
              ))}
            </View>

            {/* Days Grid */}
            <View style={styles.daysGrid}>
              {calendarCells.map((day, idx) => {
                if (day === null) {
                  return <View key={`empty-${idx}`} style={styles.dayCell} />;
                }
                const cellDate = formatDateParts(viewYear, viewMonth, day);
                const isSelected = cellDate === selectedDate;
                const isToday = cellDate === todayStr;
                return (
                  <TouchableOpacity
                    key={cellDate}
                    style={[
                      styles.dayCell,
                      isToday && !isSelected && styles.dayCellToday,
                      isSelected && styles.dayCellSelected,
                    ]}
                    onPress={() => setSelectedDate(cellDate)}>
                    <Text
                      style={[
                        styles.dayText,
                        isToday && !isSelected && styles.dayTextToday,
                        isSelected && styles.dayTextSelected,
                      ]}>
                      {day}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        {mode !== 'date' && (
          <>
            {/* Time Controls */}
            <Text style={styles.sectionLabel}>Time (24-hour)</Text>
            <View style={styles.timeRow}>
              <View style={styles.timeUnit}>
                <TouchableOpacity style={styles.stepBtn} onPress={() => stepHour(-1)}>
                  <Text style={styles.stepBtnText}>−</Text>
                </TouchableOpacity>
                <TextInput
                  style={styles.timeInput}
                  keyboardType="number-pad"
                  maxLength={2}
                  value={hourStr}
                  onFocus={() => {
                    if (isPrefilledZero(hourStr)) {
                      setHourStr('');
                    }
                  }}
                  onChangeText={(txt) => {
                    setHourStr(txt.replace(/\D/g, '').slice(0, 2));
                    setSecond(0);
                  }}
                  onBlur={() => setHourStr(pad2(clampHour(hourStr)))}
                  selectTextOnFocus
                />
                <TouchableOpacity style={styles.stepBtn} onPress={() => stepHour(1)}>
                  <Text style={styles.stepBtnText}>+</Text>
                </TouchableOpacity>
                <Text style={styles.unitCaption}>Hour</Text>
              </View>

              <Text style={styles.timeColon}>:</Text>

              <View style={styles.timeUnit}>
                <TouchableOpacity style={styles.stepBtn} onPress={() => stepMinute(-5)}>
                  <Text style={styles.stepBtnText}>−</Text>
                </TouchableOpacity>
                <TextInput
                  style={styles.timeInput}
                  keyboardType="number-pad"
                  maxLength={2}
                  value={minuteStr}
                  onFocus={() => {
                    if (isPrefilledZero(minuteStr)) {
                      setMinuteStr('');
                    }
                  }}
                  onChangeText={(txt) => {
                    setMinuteStr(txt.replace(/\D/g, '').slice(0, 2));
                    setSecond(0);
                  }}
                  onBlur={() => setMinuteStr(pad2(clampMinute(minuteStr)))}
                  selectTextOnFocus
                />
                <TouchableOpacity style={styles.stepBtn} onPress={() => stepMinute(5)}>
                  <Text style={styles.stepBtnText}>+</Text>
                </TouchableOpacity>
                <Text style={styles.unitCaption}>Min</Text>
              </View>
            </View>

            {/* Quick Minute Presets */}
            <View style={styles.minuteChipRow}>
              {['00', '15', '30', '45'].map((mm) => (
                <TouchableOpacity
                  key={mm}
                  style={[styles.minuteChip, minuteStr === mm && styles.minuteChipActive]}
                  onPress={() => {
                    setMinuteStr(mm);
                    setSecond(0);
                  }}>
                  <Text
                    style={[
                      styles.minuteChipText,
                      minuteStr === mm && styles.minuteChipTextActive,
                    ]}>
                    :{mm}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        {/* Actions */}
        <View style={styles.actions}>
          <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
            <Text style={styles.cancelBtnText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.saveBtn} onPress={handleApply}>
            <Text style={styles.saveBtnText}>Apply</Text>
          </TouchableOpacity>
        </View>
      </MagneticModalScrollView>
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
    color: '#212529',
  },
  tzTag: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6C757D',
    backgroundColor: '#F1F3F5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  presetChip: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  presetText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  navBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navBtnText: {
    fontSize: 22,
    fontWeight: '600',
    color: '#212529',
    lineHeight: 24,
  },
  monthTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
  },
  weekRow: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  weekLabel: {
    width: '14.285%',
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '600',
    color: '#868E96',
  },
  daysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 14,
  },
  dayCell: {
    width: '14.285%',
    aspectRatio: 1.15,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  dayCellToday: {
    borderWidth: 1,
    borderColor: '#007AFF',
  },
  dayCellSelected: {
    backgroundColor: '#007AFF',
  },
  dayText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#212529',
  },
  dayTextToday: {
    color: '#007AFF',
    fontWeight: '700',
  },
  dayTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6C757D',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  timeUnit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    position: 'relative',
    paddingBottom: 18,
  },
  stepBtn: {
    width: 36,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#212529',
  },
  timeInput: {
    width: 52,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#DEE2E6',
    backgroundColor: '#F8F9FA',
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '700',
    color: '#212529',
    padding: 0,
  },
  unitCaption: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    textAlign: 'center',
    fontSize: 11,
    color: '#868E96',
    fontWeight: '500',
  },
  timeColon: {
    fontSize: 22,
    fontWeight: '700',
    color: '#495057',
    paddingBottom: 18,
  },
  minuteChipRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginTop: 8,
  },
  minuteChip: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#F1F3F5',
  },
  minuteChipActive: {
    backgroundColor: '#212529',
  },
  minuteChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#495057',
  },
  minuteChipTextActive: {
    color: '#FFFFFF',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
    marginBottom: 8,
  },
  cancelBtn: {
    flex: 1,
    backgroundColor: '#E9ECEF',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#495057',
    fontWeight: '600',
    fontSize: 15,
  },
  saveBtn: {
    flex: 2,
    backgroundColor: '#007AFF',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
});
