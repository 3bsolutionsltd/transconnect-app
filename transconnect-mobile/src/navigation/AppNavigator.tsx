import React from 'react';
import { createStackNavigator } from '@react-navigation/stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';

import { useAuth } from '../contexts/AuthContext';
import LoadingScreen from '../components/LoadingScreen';

// Auth Screens
import LoginScreen from '../screens/auth/LoginScreen';
import RegisterScreen from '../screens/auth/RegisterScreen';
import ForgotPasswordScreen from '../screens/auth/ForgotPasswordScreen';
import PhoneLoginScreen from '../screens/auth/PhoneLoginScreen';
import EmailVerificationScreen from '../screens/auth/EmailVerificationScreen';

// Main App Screens
import HomeScreen from '../screens/home/HomeScreen';
import SearchScreen from '../screens/search/SearchScreen';
import BookingsScreen from '../screens/bookings/BookingsScreen';
import ProfileScreen from '../screens/profile/ProfileScreen';
import EditProfileScreen from '../screens/profile/EditProfileScreen';
import PaymentMethodsScreen from '../screens/profile/PaymentMethodsScreen';
import NotificationSettingsScreen from '../screens/profile/NotificationSettingsScreen';

// Booking Flow Screens
import RouteDetailsScreen from '../screens/booking/RouteDetailsScreen';
import SeatSelectionScreen from '../screens/booking/SeatSelectionScreen';
import PaymentScreen from '../screens/booking/PaymentScreen';
import BookingConfirmationScreen from '../screens/booking/BookingConfirmationScreen';

// Transfer Screens
import TransferRequestScreen from '../screens/booking/TransferRequestScreen';
import MyTransfersScreen from '../screens/bookings/MyTransfersScreen';
import TicketOwnershipTransfersScreen from '../screens/bookings/TicketOwnershipTransfersScreen';

// Other Screens
import TicketDetailScreen from '../screens/tickets/TicketDetailScreen';
import TicketOwnershipTransferRequestScreen from '../screens/tickets/TicketOwnershipTransferRequestScreen';

const Stack = createStackNavigator();
const Tab = createBottomTabNavigator();

const MainTabs = () => (
  <Tab.Navigator
    screenOptions={({ route }) => ({
      tabBarIcon: ({ focused, color, size }) => {
        let iconName: keyof typeof Ionicons.glyphMap;

        if (route.name === 'Home') {
          iconName = focused ? 'home' : 'home-outline';
        } else if (route.name === 'Search') {
          iconName = focused ? 'search' : 'search-outline';
        } else if (route.name === 'Bookings') {
          iconName = focused ? 'receipt' : 'receipt-outline';
        } else if (route.name === 'Profile') {
          iconName = focused ? 'person' : 'person-outline';
        } else {
          iconName = 'help-outline';
        }

        return <Ionicons name={iconName} size={size} color={color} />;
      },
      tabBarActiveTintColor: '#3B82F6',
      tabBarInactiveTintColor: 'gray',
      headerShown: false,
    })}
  >
    <Tab.Screen name="Home" component={HomeScreen} />
    <Tab.Screen name="Search" component={SearchScreen} />
    <Tab.Screen name="Bookings" component={BookingsScreen} />
    <Tab.Screen name="Profile" component={ProfileScreen} />
  </Tab.Navigator>
);

const AppStack = () => (
  <Stack.Navigator>
    <Stack.Screen 
      name="MainTabs" 
      component={MainTabs} 
      options={{ headerShown: false }}
    />
    <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
    <Stack.Screen name="Register" component={RegisterScreen} options={{ headerShown: false }} />
    <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} options={{ headerShown: false }} />
    <Stack.Screen name="PhoneLogin" component={PhoneLoginScreen} options={{ headerShown: false }} />
    <Stack.Screen name="EmailVerification" component={EmailVerificationScreen} options={{ headerShown: false }} />
    <Stack.Screen
      name="ReturnSearch"
      component={SearchScreen}
      options={{ title: 'Select Return Route' }}
    />
    <Stack.Screen 
      name="RouteDetails" 
      component={RouteDetailsScreen}
      options={{ title: 'Route Details' }}
    />
    <Stack.Screen 
      name="SeatSelection" 
      component={SeatSelectionScreen}
      options={{ headerShown: false }}
    />
    <Stack.Screen 
      name="Payment" 
      component={PaymentScreen}
      options={{ headerShown: false }}
    />
    <Stack.Screen 
      name="BookingConfirmation" 
      component={BookingConfirmationScreen}
      options={{ title: 'Booking Details' }}
    />
    <Stack.Screen 
      name="TicketDetail" 
      component={TicketDetailScreen}
      options={{ title: 'Your Ticket' }}
    />
    <Stack.Screen 
      name="EditProfile" 
      component={EditProfileScreen}
      options={{ headerShown: false }}
    />
    <Stack.Screen 
      name="PaymentMethods" 
      component={PaymentMethodsScreen}
      options={{ headerShown: false }}
    />
    <Stack.Screen 
      name="NotificationSettings" 
      component={NotificationSettingsScreen}
      options={{ headerShown: false }}
    />
    <Stack.Screen 
      name="TransferRequest" 
      component={TransferRequestScreen}
      options={{ headerShown: false }}
    />
    <Stack.Screen
      name="TicketOwnershipTransferRequest"
      component={TicketOwnershipTransferRequestScreen}
      options={{ headerShown: false }}
    />
    <Stack.Screen 
      name="MyTransfers" 
      component={MyTransfersScreen}
      options={{ headerShown: false }}
    />
    <Stack.Screen
      name="TicketOwnershipTransfers"
      component={TicketOwnershipTransfersScreen}
      options={{ headerShown: false }}
    />
  </Stack.Navigator>
);

export default function AppNavigator() {
  const { isLoading } = useAuth();

  if (isLoading) {
    return <LoadingScreen />;
  }

  return <AppStack />;
}