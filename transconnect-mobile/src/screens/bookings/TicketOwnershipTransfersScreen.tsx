import React from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ticketOwnershipTransfersApi } from '../../services/api';

type TransferAction = 'accept' | 'decline' | 'cancel';

export default function TicketOwnershipTransfersScreen({ navigation }: any) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch, isRefetching } = useQuery({
    queryKey: ['ticket-ownership-transfers'],
    queryFn: async () => {
      const [incomingResponse, outgoingResponse] = await Promise.all([
        ticketOwnershipTransfersApi.getIncoming(),
        ticketOwnershipTransfersApi.getOutgoing(),
      ]);
      return {
        incoming: incomingResponse.data?.transfers || [],
        outgoing: outgoingResponse.data?.transfers || [],
      };
    },
  });

  const actionMutation = useMutation({
    mutationFn: ({ transferId, action }: { transferId: string; action: TransferAction }) => {
      if (action === 'accept') return ticketOwnershipTransfersApi.accept(transferId);
      if (action === 'decline') return ticketOwnershipTransfersApi.decline(transferId);
      return ticketOwnershipTransfersApi.cancel(transferId);
    },
    onSuccess: (_response, variables) => {
      queryClient.invalidateQueries({ queryKey: ['ticket-ownership-transfers'] });
      queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
      const message = variables.action === 'accept'
        ? 'The ticket is now in your bookings. Its previous QR code has been replaced.'
        : variables.action === 'decline'
          ? 'The invitation was declined.'
          : 'The invitation was cancelled.';
      Alert.alert('Ticket transfer updated', message);
    },
    onError: (error: any) => {
      Alert.alert(
        'Unable to update transfer',
        error?.response?.data?.error || 'Please try again. You may need to verify your phone number first.',
      );
    },
  });

  const transferDescription = (transfer: any) => {
    const booking = transfer.booking || {};
    const route = booking.route || {};
    const date = booking.travelDate ? format(new Date(booking.travelDate), 'EEE, MMM d, yyyy') : 'Date unavailable';
    const routeName = `${route.origin || 'Origin'} → ${route.destination || 'Destination'}`;
    return { booking, routeName, date };
  };

  const renderIncoming = (transfer: any) => {
    const { booking, routeName, date } = transferDescription(transfer);
    const senderName = [transfer.sender?.firstName, transfer.sender?.lastName].filter(Boolean).join(' ') || 'A TransConnect passenger';
    return (
      <View key={transfer.id} style={styles.card}>
        <Text style={styles.cardTitle}>{routeName}</Text>
        <Text style={styles.cardDetail}>{date} · Seat {booking.seatNumber || '—'}</Text>
        <Text style={styles.cardDetail}>Invited by {senderName}</Text>
        <Text style={styles.cardDetail}>
          Passenger: {transfer.recipientFirstName} {transfer.recipientLastName}
        </Text>
        <Text style={styles.fare}>Paid fare remains UGX {Number(booking.totalAmount || 0).toLocaleString()}</Text>
        <View style={styles.actions}>
          <TouchableOpacity
            style={[styles.actionButton, styles.acceptButton]}
            onPress={() => actionMutation.mutate({ transferId: transfer.id, action: 'accept' })}
            disabled={actionMutation.isPending}
          >
            <Text style={styles.actionText}>Accept</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionButton, styles.declineButton]}
            onPress={() => actionMutation.mutate({ transferId: transfer.id, action: 'decline' })}
            disabled={actionMutation.isPending}
          >
            <Text style={[styles.actionText, styles.declineText]}>Decline</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderOutgoing = (transfer: any) => {
    const { booking, routeName, date } = transferDescription(transfer);
    return (
      <View key={transfer.id} style={styles.card}>
        <Text style={styles.cardTitle}>{routeName}</Text>
        <Text style={styles.cardDetail}>{date} · Seat {booking.seatNumber || '—'}</Text>
        <Text style={styles.cardDetail}>
          Recipient: {transfer.recipientFirstName} {transfer.recipientLastName} · {transfer.recipientPhone}
        </Text>
        <View style={styles.statusRow}>
          <Text style={[styles.status, transfer.status === 'ACCEPTED' ? styles.acceptedStatus : null]}>
            {transfer.status}
          </Text>
          {transfer.status === 'PENDING' ? (
            <TouchableOpacity
              onPress={() => actionMutation.mutate({ transferId: transfer.id, action: 'cancel' })}
              disabled={actionMutation.isPending}
            >
              <Text style={styles.cancelText}>Cancel invitation</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={24} color="#1F2937" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Ticket transfers</Text>
        <TouchableOpacity onPress={() => refetch()} style={styles.refreshButton} disabled={isRefetching}>
          {isRefetching ? <ActivityIndicator size="small" color="#2563EB" /> : (
            <Ionicons name="refresh-outline" size={22} color="#2563EB" />
          )}
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.stateText}>Loading ticket transfers…</Text>
        </View>
      ) : isError ? (
        <View style={styles.centered}>
          <Text style={styles.stateText}>Couldn’t load ticket transfers.</Text>
          <TouchableOpacity style={styles.retryButton} onPress={() => refetch()}>
            <Text style={styles.retryText}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.sectionTitle}>Invitations for you</Text>
          {data?.incoming.length ? data.incoming.map(renderIncoming) : (
            <Text style={styles.emptyText}>No tickets are waiting for your acceptance.</Text>
          )}

          <Text style={[styles.sectionTitle, styles.outgoingHeading]}>Invitations you sent</Text>
          {data?.outgoing.length ? data.outgoing.map(renderOutgoing) : (
            <Text style={styles.emptyText}>You haven’t invited anyone to receive a ticket.</Text>
          )}
        </ScrollView>
      )}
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
  refreshButton: { width: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, paddingBottom: 32 },
  sectionTitle: { fontSize: 17, fontWeight: '700', color: '#1F2937', marginBottom: 10 },
  outgoingHeading: { marginTop: 24 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 16, marginBottom: 12 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: '#111827', marginBottom: 6 },
  cardDetail: { fontSize: 14, color: '#4B5563', marginTop: 4 },
  fare: { fontSize: 14, fontWeight: '600', color: '#111827', marginTop: 10 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  actionButton: { flex: 1, minHeight: 42, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  acceptButton: { backgroundColor: '#2563EB' },
  declineButton: { backgroundColor: '#F3F4F6' },
  actionText: { color: '#FFFFFF', fontWeight: '700' },
  declineText: { color: '#374151' },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 },
  status: { fontSize: 12, fontWeight: '700', color: '#92400E', backgroundColor: '#FEF3C7', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 20 },
  acceptedStatus: { color: '#065F46', backgroundColor: '#D1FAE5' },
  cancelText: { color: '#B91C1C', fontWeight: '600' },
  emptyText: { fontSize: 14, color: '#6B7280', backgroundColor: '#FFFFFF', padding: 14, borderRadius: 10 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  stateText: { color: '#6B7280', marginTop: 10, textAlign: 'center' },
  retryButton: { marginTop: 14, paddingHorizontal: 18, paddingVertical: 10, backgroundColor: '#2563EB', borderRadius: 8 },
  retryText: { color: '#FFFFFF', fontWeight: '600' },
});
