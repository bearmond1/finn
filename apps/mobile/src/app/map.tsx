import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { WebView } from 'react-native-webview';

import {
  getBaseCurrency,
  listSpendingPlacesNear,
  SpendingPlacePin,
} from '@/db/repo';
import {
  convertToBaseCurrency,
  getCachedOrFallbackRates,
  getExchangeRates,
} from '@/services/exchange-rates';
import {
  refreshLocationAndGuess,
  useLocationSnapshot,
} from '@/services/location';
import { formatMoney } from '@/utils/format';

const MAP_RADIUS_METERS = 3000;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildLeafletHtml(
  centerLat: number,
  centerLon: number,
  pins: Array<{
    lat: number;
    lon: number;
    badge: string;
    label: string;
    txns: Array<{ title: string; amountLabel: string; date: string }>;
  }>
): string {
  const pinsJson = JSON.stringify(pins)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { height: 100%; width: 100%; margin: 0; padding: 0; font-family: -apple-system, Roboto, sans-serif; }
    .price-pin {
      background: #212529;
      color: #ffffff;
      font-weight: 700;
      font-size: 12px;
      padding: 4px 8px;
      border-radius: 14px;
      border: 2px solid #ffffff;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
      white-space: nowrap;
      display: inline-block;
      transform: translate(-50%, -100%);
    }
    .me-dot {
      width: 16px;
      height: 16px;
      background: #007AFF;
      border: 3px solid #ffffff;
      border-radius: 50%;
      box-shadow: 0 0 0 6px rgba(0,122,255,0.25);
    }
    .popup-title { font-weight: 700; font-size: 14px; margin-bottom: 4px; color: #212529; }
    .popup-total { font-weight: 700; font-size: 13px; color: #D32F2F; margin-bottom: 6px; }
    .popup-row { font-size: 12px; color: #495057; padding: 2px 0; border-top: 1px solid #f1f3f5; display: flex; justify-content: space-between; gap: 10px; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    const center = [${centerLat}, ${centerLon}];
    const pins = ${pinsJson};
    const map = L.map('map', { zoomControl: true }).setView(center, 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(map);

    const radiusCircle = L.circle(center, {
      radius: ${MAP_RADIUS_METERS},
      color: '#007AFF',
      weight: 2,
      fillColor: '#007AFF',
      fillOpacity: 0.08
    }).addTo(map);

    L.marker(center, {
      icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [16, 16], iconAnchor: [8, 8] })
    }).addTo(map).bindPopup('<b>Current Location</b>');

    pins.forEach(function(p) {
      const icon = L.divIcon({
        className: '',
        html: '<div class="price-pin">' + p.badge + '</div>',
        iconSize: [0, 0]
      });
      const rowsHtml = p.txns.slice(0, 6).map(function(t) {
        return '<div class="popup-row"><span>' + t.title + ' (' + t.date + ')</span><b>' + t.amountLabel + '</b></div>';
      }).join('');
      const moreHtml = p.txns.length > 6 ? '<div style="font-size:11px;color:#868E96;margin-top:4px;">+' + (p.txns.length - 6) + ' more</div>' : '';
      const popupHtml = '<div class="popup-title">' + p.label + '</div><div class="popup-total">' + p.badge + '</div>' + rowsHtml + moreHtml;
      L.marker([p.lat, p.lon], { icon: icon }).addTo(map).bindPopup(popupHtml);
    });

    map.fitBounds(radiusCircle.getBounds(), { padding: [20, 20] });
  </script>
</body>
</html>`;
}

export default function SpendingMapScreen() {
  const params = useLocalSearchParams<{ lat?: string; lon?: string }>();
  const loc = useLocationSnapshot();

  const [pins, setPins] = useState<SpendingPlacePin[]>([]);
  const [baseCurrency, setBaseCurrency] = useState('USD');
  const [rates, setRates] = useState<Record<string, number>>({});

  const centerLat = params.lat ? parseFloat(params.lat) : loc.latitude;
  const centerLon = params.lon ? parseFloat(params.lon) : loc.longitude;

  const hasCenter =
    centerLat !== null &&
    centerLon !== null &&
    Number.isFinite(centerLat) &&
    Number.isFinite(centerLon);

  const fxReqSeqRef = useRef(0);

  const loadPins = useCallback(() => {
    const base = getBaseCurrency();
    setBaseCurrency(base);
    const cached = getCachedOrFallbackRates(base);
    setRates(cached.rates);
    const seq = ++fxReqSeqRef.current;
    getExchangeRates(base)
      .then((res) => {
        if (seq === fxReqSeqRef.current) {
          setRates(res.rates);
        }
      })
      .catch(() => {
        // Fallback rates are already displayed
      });

    if (hasCenter && centerLat !== null && centerLon !== null) {
      try {
        setPins(listSpendingPlacesNear(centerLat, centerLon, MAP_RADIUS_METERS));
      } catch (e) {
        console.error('Error loading nearby spending pins:', e);
      }
    }
  }, [centerLat, centerLon, hasCenter]);

  useFocusEffect(
    useCallback(() => {
      if (!hasCenter) {
        refreshLocationAndGuess();
      }
      loadPins();
      return () => {
        fxReqSeqRef.current += 1;
      };
    }, [hasCenter, loadPins])
  );

  const totalSpentInBase = useMemo(() => {
    let total = 0;
    for (const pin of pins) {
      for (const [curr, amt] of Object.entries(pin.totalByCurrency)) {
        total += convertToBaseCurrency(amt, curr, baseCurrency, rates);
      }
    }
    return total;
  }, [pins, baseCurrency, rates]);

  const mapHtml = useMemo(() => {
    if (!hasCenter || centerLat === null || centerLon === null) return '';
    const formattedPins = pins.map((pin) => {
      const currencyEntries = Object.entries(pin.totalByCurrency);
      const badge =
        currencyEntries.length === 1
          ? `${currencyEntries[0][0]} ${formatMoney(currencyEntries[0][1])}`
          : `${baseCurrency} ${formatMoney(
              currencyEntries.reduce(
                (acc, [curr, amt]) => acc + convertToBaseCurrency(amt, curr, baseCurrency, rates),
                0
              )
            )}`;
      return {
        lat: pin.latitude,
        lon: pin.longitude,
        badge: escapeHtml(badge),
        label: escapeHtml(pin.label),
        txns: pin.transactions.map((t) => ({
          title: escapeHtml(t.payee || t.category_name || 'Expense'),
          amountLabel: escapeHtml(`${t.currency} ${formatMoney(t.amount)}`),
          date: escapeHtml(t.date),
        })),
      };
    });
    return buildLeafletHtml(centerLat, centerLon, formattedPins);
  }, [baseCurrency, centerLat, centerLon, hasCenter, pins, rates]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <View style={styles.container}>
        {hasCenter ? (
          Platform.OS === 'web' ? (
            <View style={styles.webPlaceholder}>
              <Text style={styles.placeholderTitle}>
                Map centered at {centerLat!.toFixed(5)}, {centerLon!.toFixed(5)} (3 km radius)
              </Text>
              <Text style={styles.placeholderSub}>
                {pins.length} spending place(s) found within 3 km.
              </Text>
            </View>
          ) : (
            <WebView
              style={styles.webview}
              originWhitelist={['about:blank', 'https://*']}
              onShouldStartLoadWithRequest={(req) =>
                req.url === 'about:blank' || req.url.startsWith('data:')
              }
              source={{ html: mapHtml }}
              javaScriptEnabled
              domStorageEnabled
            />
          )
        ) : (
          <View style={styles.loadingWrap}>
            {loc.loading ? (
              <>
                <ActivityIndicator size="large" color="#007AFF" />
                <Text style={styles.loadingText}>Acquiring current GPS location...</Text>
              </>
            ) : (
              <>
                <Text style={styles.placeholderTitle}>Location unavailable</Text>
                <Text style={styles.placeholderSub}>
                  Grant GPS permission to view your spending map within 3 km.
                </Text>
                <TouchableOpacity
                  style={styles.retryBtn}
                  onPress={() => refreshLocationAndGuess()}>
                  <Text style={styles.retryBtnText}>Refresh GPS</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}

        {/* Bottom Summary Bar */}
        <View style={styles.summaryBar}>
          <View style={styles.summaryLeft}>
            <Text style={styles.summaryTitle}>
              {pins.length} place{pins.length === 1 ? '' : 's'} within 3 km
            </Text>
            <Text style={styles.summaryAmount}>
              Total spent: {baseCurrency} {formatMoney(totalSpentInBase)}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              refreshLocationAndGuess().catch(() => {});
            }}>
            <Text style={styles.refreshBtnText}>Refresh</Text>
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  container: {
    flex: 1,
  },
  webview: {
    flex: 1,
  },
  webPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  loadingText: {
    fontSize: 14,
    color: '#6C757D',
  },
  placeholderTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#212529',
    textAlign: 'center',
  },
  placeholderSub: {
    fontSize: 13,
    color: '#6C757D',
    textAlign: 'center',
    marginTop: 4,
  },
  retryBtn: {
    marginTop: 12,
    backgroundColor: '#007AFF',
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 12,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: '#E9ECEF',
  },
  summaryLeft: {
    flex: 1,
    marginRight: 12,
  },
  summaryTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6C757D',
    textTransform: 'uppercase',
  },
  summaryAmount: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
    marginTop: 2,
  },
  refreshBtn: {
    backgroundColor: '#212529',
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  refreshBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 13,
  },
});
