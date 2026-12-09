import React, { useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { customerCommunicationsApi } from '../services/api';
import { openWhatsAppSupport, type CustomerCommunicationInfo } from '../services/customerCommunications';

interface CustomerSupportButtonProps {
  compact?: boolean;
  message: string;
}

export default function CustomerSupportButton({
  compact = false,
  message,
}: CustomerSupportButtonProps) {
  const [supportInfo, setSupportInfo] = useState<CustomerCommunicationInfo | null>(null);

  useEffect(() => {
    let active = true;
    customerCommunicationsApi.getPublic()
      .then((response) => {
        if (active) setSupportInfo(response.data);
      })
      .catch((error) => console.error('Unable to load customer support settings:', error));

    return () => {
      active = false;
    };
  }, []);

  const showSupportOptions = () => {
    const actions: Array<{ text: string; onPress?: () => void }> = [];
    if (supportInfo?.whatsappNumber) {
      actions.push({
        text: 'WhatsApp',
        onPress: () => {
          void openWhatsAppSupport(supportInfo.whatsappNumber, message)
            .catch((error) => Alert.alert('Unable to open WhatsApp', error.message));
        },
      });
    }
    if (supportInfo?.supportPhone) {
      actions.push({
        text: 'Call',
        onPress: () => {
          void Linking.openURL(`tel:${supportInfo.supportPhone.replace(/[^\d+]/g, '')}`)
            .catch((error) => Alert.alert('Unable to call support', error.message));
        },
      });
    }
    if (supportInfo?.supportEmail) {
      actions.push({
        text: 'Email',
        onPress: () => {
          void Linking.openURL(`mailto:${supportInfo.supportEmail}`)
            .catch((error) => Alert.alert('Unable to email support', error.message));
        },
      });
    }

    const details = [
      supportInfo?.supportPhone ? `Phone: ${supportInfo.supportPhone}` : '',
      supportInfo?.supportEmail ? `Email: ${supportInfo.supportEmail}` : '',
      supportInfo?.supportHours ? `Hours: ${supportInfo.supportHours}` : '',
    ].filter(Boolean).join('\n');

    Alert.alert(
      'Help & Support',
      details || 'Contact options are not available right now.',
      [...actions, { text: 'Close', style: 'cancel' }],
    );
  };

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Contact customer support"
      style={[styles.button, compact && styles.compactButton]}
      onPress={showSupportOptions}
    >
      <Ionicons name="help-circle-outline" size={compact ? 18 : 20} color="#2563EB" />
      <Text style={[styles.label, compact && styles.compactLabel]}>
        {compact ? 'Help' : 'Need help? Contact support'}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 16,
  },
  compactButton: {
    marginTop: 0,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  label: {
    color: '#2563EB',
    fontSize: 14,
    fontWeight: '600',
  },
  compactLabel: {
    fontSize: 13,
  },
});
