import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ticketOwnershipTransfersApi } from '../../services/api';
import { canTransferTicket } from '../../utils/bookingUtils';

export default function TicketOwnershipTransferRequestScreen({ route, navigation }: any) {
  const { booking } = route.params as { booking: any };
  const queryClient = useQueryClient();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');

  const requestMutation = useMutation({
    mutationFn: () => ticketOwnershipTransfersApi.request(booking.id, {
      recipientFirstName: firstName.trim(),
      recipientLastName: lastName.trim(),
      recipientPhone: phone.trim(),
    }),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['ticket-ownership-transfers'] });
      Alert.alert(
        'Transfer invitation sent',
        response.data?.message || 'The recipient must accept before ticket ownership changes.',
        [{ text: 'OK', onPress: () => navigation.goBack() }],
      );
    },
    onError: (error: any) => {
      const message = error?.response?.data?.error || 'Could not create the ticket transfer. Please try again.';
      Alert.alert('Unable to transfer ticket', message);
    },
  });

  const submit = () => {
    if (!canTransferTicket(booking)) {
      Alert.alert('Ticket unavailable', 'Only paid, confirmed tickets for future travel can be transferred.');
      return;
    }
    if (!firstName.trim() || !lastName.trim() || !phone.trim()) {
      Alert.alert('Details required', 'Enter the recipient’s first name, last name, and phone number.');
      return;
    }

    Alert.alert(
      'Invite passenger',
      `Invite ${firstName.trim()} ${lastName.trim()} to receive this ticket? The ticket stays in your account until they accept.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Send invitation', onPress: () => requestMutation.mutate() },
      ],
    );
  };

  const routeName = `${booking.route?.origin || booking.boardingStop || 'Origin'} → ${booking.route?.destination || booking.alightingStop || 'Destination'}`;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={24} color="#1F2937" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Transfer ticket</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.bookingCard}>
          <Text style={styles.sectionTitle}>Ticket details</Text>
          <Text style={styles.route}>{routeName}</Text>
          <Text style={styles.detail}>
            {format(new Date(booking.travelDate), 'EEE, MMM d, yyyy')} · Seat {booking.seatNumber}
          </Text>
          <Text style={styles.detail}>Paid fare: UGX {Number(booking.totalAmount || 0).toLocaleString()}</Text>
        </View>

        <View style={styles.formCard}>
          <Text style={styles.sectionTitle}>Recipient</Text>
          <Text style={styles.label}>First name</Text>
          <TextInput
            style={styles.input}
            value={firstName}
            onChangeText={setFirstName}
            placeholder="Recipient first name"
            placeholderTextColor="#9CA3AF"
            autoCapitalize="words"
            textContentType="givenName"
          />
          <Text style={styles.label}>Last name</Text>
          <TextInput
            style={styles.input}
            value={lastName}
            onChangeText={setLastName}
            placeholder="Recipient last name"
            placeholderTextColor="#9CA3AF"
            autoCapitalize="words"
            textContentType="familyName"
          />
          <Text style={styles.label}>Phone number</Text>
          <TextInput
            style={styles.input}
            value={phone}
            onChangeText={setPhone}
            placeholder="+256 7XX XXX XXX"
            placeholderTextColor="#9CA3AF"
            keyboardType="phone-pad"
            textContentType="telephoneNumber"
          />
        </View>

        <View style={styles.notice}>
          <Ionicons name="information-circle-outline" size={20} color="#1D4ED8" />
          <Text style={styles.noticeText}>
            The recipient must sign in or register with this phone number, verify it, and accept the invitation. Until then, the ticket remains yours. When accepted, booking access moves to them, the paid fare stays unchanged, and your old QR is invalidated.
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.submitButton, requestMutation.isPending && styles.disabledButton]}
          onPress={submit}
          disabled={requestMutation.isPending}
        >
          {requestMutation.isPending ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Ionicons name="person-add-outline" size={20} color="#FFFFFF" />
              <Text style={styles.submitText}>Send transfer invitation</Text>
            </>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  backButton: { padding: 4 },
  headerTitle: { fontSize: 18, fontWeight: '600', color: '#1F2937' },
  headerSpacer: { width: 32 },
  content: { padding: 16, paddingBottom: 32, gap: 16 },
  bookingCard: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 16 },
  formCard: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 16 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#1F2937', marginBottom: 12 },
  route: { fontSize: 17, fontWeight: '600', color: '#111827', marginBottom: 6 },
  detail: { fontSize: 14, color: '#4B5563', marginTop: 4 },
  label: { fontSize: 14, fontWeight: '600', color: '#374151', marginBottom: 6, marginTop: 10 },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 12,
    color: '#111827',
    backgroundColor: '#FFFFFF',
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
  },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 19, color: '#1E40AF' },
  submitButton: {
    minHeight: 50,
    borderRadius: 10,
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  disabledButton: { opacity: 0.65 },
  submitText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
});
