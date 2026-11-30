import React, { useState, useEffect, useCallback } from 'react';
import { 
  MapPin, 
  Clock, 
  AlertCircle,
  Eye,
  BarChart3,
  Plus,
  X
} from 'lucide-react';
import RouteServiceClassEditor, {
  buildServiceClassPayload,
  RouteServiceClassDraft,
} from '../RouteServiceClassEditor';

const OperatorRoutes = () => {
  const [routes, setRoutes] = useState<any[]>([]);
  const [buses, setBuses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRoute, setSelectedRoute] = useState<any>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [routeForm, setRouteForm] = useState({
    origin: '',
    destination: '',
    via: '',
    distance: '',
    duration: '',
    price: '',
    departureTime: '',
    busId: '',
    segmentPrices: [] as string[]
  });
  const [serviceClassDrafts, setServiceClassDrafts] = useState<RouteServiceClassDraft[]>([
    { name: 'Standard', fullRouteFare: '', seats: 'all' },
  ]);

  const journeyLocations = () => [
    routeForm.origin.trim(),
    ...routeForm.via.split(',').map(location => location.trim()).filter(Boolean),
    routeForm.destination.trim()
  ].filter((location, index, locations) => location && locations.indexOf(location) === index);

  const updateSegmentPrice = (index: number, value: string) => {
    const segmentPrices = [...routeForm.segmentPrices];
    segmentPrices[index] = value;
    setRouteForm({ ...routeForm, segmentPrices });
  };

  const API_BASE_URL = (process.env.REACT_APP_API_URL || 'http://localhost:5000/api').replace(/\/api\/?$/, '') + '/api';

  const loadBuses = useCallback(async () => {
    try {
      const token = localStorage.getItem('admin_token');
      const response = await fetch(`${API_BASE_URL}/operator-management/buses`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });

      if (response.ok) {
        const data = await response.json();
        setBuses(data || []);
      }
    } catch (error) {
      console.error('Error loading buses:', error);
    }
  }, [API_BASE_URL]);

  const loadRoutes = useCallback(async () => {
    try {
      const token = localStorage.getItem('admin_token');
      // Use operator-specific endpoint to only fetch their routes
      const response = await fetch(`${API_BASE_URL}/operator-management/routes`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });

      if (response.ok) {
        const data = await response.json();
        setRoutes(data.routes || data || []);
      } else {
        console.warn('Failed to load operator routes, using fallback data');
      }
    } catch (error) {
      console.error('Error loading routes:', error);
      // Fallback demo data
      setRoutes([
        {
          id: '1',
          origin: 'Kampala',
          destination: 'Jinja',
          via: ['Mukono', 'Lugazi'],
          distance: 87,
          duration: 90,
          price: 15000,
          departureTime: '08:00',
          active: true,
          bus: {
            plateNumber: 'UBK 123A',
            capacity: 14
          },
          bookings: 45,
          revenue: 675000,
          averageOccupancy: 78
        },
        {
          id: '2',
          origin: 'Jinja',
          destination: 'Kampala',
          via: ['Lugazi', 'Mukono'],
          distance: 87,
          duration: 90,
          price: 15000,
          departureTime: '15:00',
          active: true,
          bus: {
            plateNumber: 'UBK 123A',
            capacity: 14
          },
          bookings: 38,
          revenue: 570000,
          averageOccupancy: 65
        },
        {
          id: '3',
          origin: 'Kampala',
          destination: 'Entebbe',
          via: ['Kajjansi'],
          distance: 42,
          duration: 45,
          price: 10000,
          departureTime: '09:30',
          active: true,
          bus: {
            plateNumber: 'UBL 456B',
            capacity: 18
          },
          bookings: 32,
          revenue: 320000,
          averageOccupancy: 58
        }
      ]);
    } finally {
      setLoading(false);
    }
  }, [API_BASE_URL]);

  useEffect(() => {
    loadRoutes();
    loadBuses();
  }, [loadRoutes, loadBuses]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);

    try {
      const token = localStorage.getItem('admin_token');
      const via = routeForm.via ? routeForm.via.split(',').map(s => s.trim()).filter(s => s) : [];
      const selectedBus = buses.find((bus) => bus.id === routeForm.busId);
      if (!selectedBus) {
        throw new Error('Select a bus before configuring service classes.');
      }
      const serviceClasses = buildServiceClassPayload(
        serviceClassDrafts,
        Number(selectedBus.capacity),
        Number(routeForm.price)
      );
      const defaultClass = serviceClasses[0];

      const response = await fetch(`${API_BASE_URL}/operator-management/routes`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          origin: routeForm.origin,
          destination: routeForm.destination,
          via,
          distance: parseFloat(routeForm.distance),
          duration: parseInt(routeForm.duration),
          price: defaultClass.fullRouteFare,
          serviceClass: defaultClass.name,
          serviceClasses,
          departureTime: routeForm.departureTime,
          busId: routeForm.busId
        })
      });

      if (response.ok) {
        const data = await response.json();
        const routeId = data.route?.id;
        const locations = journeyLocations();
        const segmentPrices = routeForm.segmentPrices.map(value => Number(value));

        if (routeId && locations.length > 1) {
          const totalDistance = Number(routeForm.distance);
          const totalDuration = Number(routeForm.duration);
          const cumulativePrice = segmentPrices.reduce((sum, value) => sum + value, 0);
          const journeyResponse = await fetch(`${API_BASE_URL}/routes/${routeId}/journey-config`, {
            method: 'PUT',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              locations: locations.map((name, index) => ({
                name,
                distanceKm: totalDistance * index / (locations.length - 1),
                durationMinutes: Math.round(totalDuration * index / (locations.length - 1)),
                price: segmentPrices.slice(0, index).reduce((sum, value) => sum + value, 0)
              }))
            })
          });

          if (!journeyResponse.ok) {
            const journeyError = await journeyResponse.json();
            throw new Error(journeyError.error || 'Failed to save journey pricing');
          }

          if (Math.round(cumulativePrice) !== Number(routeForm.price)) {
            alert(`Route created. Segment fares total UGX ${cumulativePrice.toLocaleString()}, while the route price is UGX ${Number(routeForm.price).toLocaleString()}.`);
          } else {
            alert('Route and segment pricing saved successfully!');
          }
        }
        setShowAddForm(false);
        setRouteForm({
          origin: '',
          destination: '',
          via: '',
          distance: '',
          duration: '',
          price: '',
          departureTime: '',
          busId: '',
          segmentPrices: []
        });
        setServiceClassDrafts([{ name: 'Standard', fullRouteFare: '', seats: 'all' }]);
        loadRoutes();
      } else {
        const error = await response.json();
        alert(`Failed to create route: ${error.error || error.message || 'Unknown error'}`);
      }
    } catch (error) {
      console.error('Error creating route:', error);
      alert(error instanceof Error ? error.message : 'Failed to create route. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const formatCurrency = (amount: number) => `UGX ${amount.toLocaleString()}`;
  const formatDuration = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  };

  const getOccupancyColor = (occupancy: number) => {
    if (occupancy >= 80) return 'text-green-600';
    if (occupancy >= 60) return 'text-yellow-600';
    return 'text-red-600';
  };

  const getOccupancyBgColor = (occupancy: number) => {
    if (occupancy >= 80) return 'bg-green-100';
    if (occupancy >= 60) return 'bg-yellow-100';
    return 'bg-red-100';
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-8 bg-gray-200 rounded w-1/3 animate-pulse"></div>
        <div className="space-y-4">
          {[1, 2, 3].map(i => (
            <div key={i} className="bg-white p-6 rounded-lg shadow animate-pulse">
              <div className="h-6 bg-gray-200 rounded w-1/2 mb-4"></div>
              <div className="space-y-2">
                <div className="h-4 bg-gray-200 rounded w-3/4"></div>
                <div className="h-4 bg-gray-200 rounded w-1/2"></div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">My Routes</h1>
          <p className="text-gray-600">View and monitor your route performance</p>
        </div>
        <div className="flex items-center space-x-4">
          <button
            onClick={() => setShowAddForm(true)}
            className="inline-flex items-center px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
          >
            <Plus className="h-5 w-5 mr-2" />
            Add Route
          </button>
          <div className="text-sm text-gray-500">
            {routes.length} active routes
          </div>
        </div>
      </div>

      {/* Add Route Form Modal */}
      {showAddForm && (
        <div className="fixed inset-0 bg-gray-600 bg-opacity-50 overflow-y-auto h-full w-full z-50">
          <div className="relative top-10 mx-auto p-6 border w-full max-w-2xl shadow-lg rounded-lg bg-white">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-2xl font-semibold text-gray-900">Add New Route</h3>
              <button 
                onClick={() => setShowAddForm(false)}
                className="text-gray-400 hover:text-gray-600 text-2xl"
              >
                <X className="h-6 w-6" />
              </button>
            </div>
            
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Origin <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={routeForm.origin}
                    onChange={(e) => setRouteForm({ ...routeForm, origin: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-green-500 focus:border-transparent"
                    placeholder="e.g., Kampala"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Destination <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={routeForm.destination}
                    onChange={(e) => setRouteForm({ ...routeForm, destination: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-green-500 focus:border-transparent"
                    placeholder="e.g., Jinja"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Via (Optional - comma separated)
                </label>
                <input
                  type="text"
                  value={routeForm.via}
                  onChange={(e) => setRouteForm({ ...routeForm, via: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-green-500 focus:border-transparent"
                  placeholder="e.g., Mukono, Lugazi"
                />
                <p className="text-xs text-gray-500 mt-1">Enter intermediate stops separated by commas</p>
              </div>

              {journeyLocations().length > 1 && (
                <div className="border border-blue-100 rounded-lg p-4 bg-blue-50">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h4 className="font-medium text-gray-900">Segment fares</h4>
                      <p className="text-xs text-gray-600">
                        Enter the base-class fare for each leg. The total should match the base route fare;
                        other class fares are currently scaled proportionally.
                      </p>
                    </div>
                    <span className="text-xs text-gray-600">
                      Total: UGX {routeForm.segmentPrices.reduce((sum, value) => sum + (Number(value) || 0), 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {journeyLocations().slice(0, -1).map((location, index) => (
                      <div key={`${location}-${journeyLocations()[index + 1]}`} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                        <span className="text-sm text-gray-800">{location}</span>
                        <span className="text-gray-400">→</span>
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-gray-800">{journeyLocations()[index + 1]}</span>
                          <input
                            type="number"
                            min="1"
                            required
                            value={routeForm.segmentPrices[index] || ''}
                            onChange={(event) => updateSegmentPrice(index, event.target.value)}
                            className="w-28 px-2 py-1 border border-gray-300 rounded-md"
                            placeholder="Fare UGX"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Distance (km) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    required
                    step="0.1"
                    value={routeForm.distance}
                    onChange={(e) => setRouteForm({ ...routeForm, distance: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-green-500 focus:border-transparent"
                    placeholder="87"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Duration (min) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    required
                    value={routeForm.duration}
                    onChange={(e) => setRouteForm({ ...routeForm, duration: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-green-500 focus:border-transparent"
                    placeholder="90"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Base route fare (UGX) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    required
                    value={routeForm.price}
                    onChange={(e) => setRouteForm({ ...routeForm, price: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-green-500 focus:border-transparent"
                    placeholder="15000"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Operator-set full-route fare for the base/default class.
                  </p>
                </div>
              </div>

              <RouteServiceClassEditor
                drafts={serviceClassDrafts}
                onChange={setServiceClassDrafts}
              />

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Departure Time <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="time"
                    required
                    value={routeForm.departureTime}
                    onChange={(e) => setRouteForm({ ...routeForm, departureTime: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-green-500 focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Assign Bus <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={routeForm.busId}
                    onChange={(e) => setRouteForm({ ...routeForm, busId: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-green-500 focus:border-transparent"
                  >
                    <option value="">Select a bus</option>
                    {buses.map((bus) => (
                      <option key={bus.id} value={bus.id}>
                        {bus.plateNumber} - {bus.model} ({bus.capacity} seats)
                      </option>
                    ))}
                  </select>
                  {buses.length === 0 && (
                    <p className="text-xs text-amber-600 mt-1">
                      Please add buses first before creating routes
                    </p>
                  )}
                </div>
              </div>

              <div className="flex justify-end space-x-3 pt-4 border-t">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-4 py-2 border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50"
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || buses.length === 0}
                  className="px-4 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 disabled:bg-gray-400 disabled:cursor-not-allowed flex items-center"
                >
                  {submitting ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                      Creating...
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4 mr-2" />
                      Create Route
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Route Performance Summary */}
      {routes.length > 0 && (
        <div className="bg-white p-6 rounded-lg shadow">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Performance Overview</h2>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-6">
            <div className="text-center">
              <p className="text-sm text-gray-500">Total Bookings</p>
              <p className="text-2xl font-bold text-gray-900">
                {routes.reduce((sum, route) => sum + (route.bookings || 0), 0)}
              </p>
            </div>
            <div className="text-center">
              <p className="text-sm text-gray-500">Total Revenue</p>
              <p className="text-2xl font-bold text-green-600">
                {formatCurrency(routes.reduce((sum, route) => sum + (route.revenue || 0), 0))}
              </p>
            </div>
            <div className="text-center">
              <p className="text-sm text-gray-500">Avg. Occupancy</p>
              <p className="text-2xl font-bold text-blue-600">
                {Math.round(routes.reduce((sum, route) => sum + (route.averageOccupancy || 0), 0) / routes.length)}%
              </p>
            </div>
            <div className="text-center">
              <p className="text-sm text-gray-500">Best Route</p>
              <p className="text-lg font-bold text-purple-600">
                {routes.sort((a, b) => (b.revenue || 0) - (a.revenue || 0))[0]?.origin} → {routes.sort((a, b) => (b.revenue || 0) - (a.revenue || 0))[0]?.destination}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Routes List */}
      <div className="space-y-4">
        {routes.map((route) => (
          <div key={route.id} className="bg-white p-6 rounded-lg shadow border-l-4 border-blue-500">
            <div className="flex items-start justify-between mb-4">
              <div className="flex-1">
                <div className="flex items-center space-x-3 mb-2">
                  <div className="bg-blue-100 p-2 rounded-lg">
                    <MapPin className="h-5 w-5 text-blue-600" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-gray-900">
                      {route.origin} → {route.destination}
                    </h3>
                    <div className="flex items-center text-sm text-gray-600 space-x-4">
                      <span className="flex items-center">
                        <Clock className="h-4 w-4 mr-1" />
                        {route.departureTime}
                      </span>
                      <span>{formatDuration(route.duration)}</span>
                      <span>{route.distance} km</span>
                    </div>
                  </div>
                </div>
                
                {route.via && (
                  <div className="ml-11 mb-3">
                    <p className="text-sm text-gray-500">
                      Via: {route.via}
                    </p>
                  </div>
                )}
              </div>
              
              <div className="text-right">
                <span className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium ${
                  route.active 
                    ? 'bg-green-100 text-green-800' 
                    : 'bg-gray-100 text-gray-800'
                }`}>
                  {route.active ? 'Active' : 'Inactive'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-4">
              <div>
                <p className="text-sm text-gray-500">Price</p>
                <p className="font-semibold text-green-600">{formatCurrency(route.price)}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Bus</p>
                <p className="font-medium">{route.bus?.plateNumber}</p>
                <p className="text-xs text-gray-500">{route.bus?.capacity} seats</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Bookings</p>
                <p className="font-semibold text-blue-600">{route.bookings || 0}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Revenue</p>
                <p className="font-semibold text-green-600">{formatCurrency(route.revenue || 0)}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Occupancy</p>
                <div className="flex items-center space-x-2">
                  <p className={`font-semibold ${getOccupancyColor(route.averageOccupancy || 0)}`}>
                    {route.averageOccupancy || 0}%
                  </p>
                  <div className={`px-2 py-1 rounded-full text-xs ${getOccupancyBgColor(route.averageOccupancy || 0)}`}>
                    {route.averageOccupancy >= 80 ? 'Excellent' : 
                     route.averageOccupancy >= 60 ? 'Good' : 'Low'}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-gray-200">
              <div className="text-sm text-gray-500">
                Last updated: {new Date().toLocaleDateString()}
              </div>
              <div className="flex space-x-2">
                <button 
                  onClick={() => setSelectedRoute(route)}
                  className="inline-flex items-center px-3 py-1 border border-gray-300 text-sm text-gray-700 rounded-md hover:bg-gray-50 transition-colors"
                >
                  <Eye className="h-4 w-4 mr-1" />
                  View Details
                </button>
                <button className="inline-flex items-center px-3 py-1 border border-blue-300 text-sm text-blue-700 rounded-md hover:bg-blue-50 transition-colors">
                  <BarChart3 className="h-4 w-4 mr-1" />
                  Analytics
                </button>
              </div>
            </div>
          </div>
        ))}
        
        {routes.length === 0 && (
          <div className="bg-white p-12 rounded-lg shadow text-center">
            <MapPin className="h-12 w-12 mx-auto text-gray-300 mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">No routes assigned</h3>
            <p className="text-gray-600 mb-4">
              Contact the admin to set up routes for your buses
            </p>
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 max-w-md mx-auto">
              <div className="flex items-start">
                <AlertCircle className="h-5 w-5 text-blue-600 mr-2 mt-0.5 flex-shrink-0" />
                <div className="text-left">
                  <p className="text-sm text-blue-900 font-medium">Need routes?</p>
                  <p className="text-sm text-blue-700">
                    Contact the system administrator to request route assignments for your registered buses.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Route Details Modal */}
      {selectedRoute && (
        <div className="fixed inset-0 bg-gray-600 bg-opacity-50 overflow-y-auto h-full w-full z-50">
          <div className="relative top-10 mx-auto p-5 border w-full max-w-2xl shadow-lg rounded-md bg-white">
            <div className="mt-3">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-xl font-semibold text-gray-900">Route Details</h3>
                <button 
                  onClick={() => setSelectedRoute(null)}
                  className="text-gray-400 hover:text-gray-600 text-2xl"
                >
                  ×
                </button>
              </div>
              
              <div className="space-y-6">
                <div className="bg-gray-50 p-4 rounded-lg">
                  <h4 className="font-medium text-gray-900 mb-2">Route Information</h4>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-gray-500">From</p>
                      <p className="font-medium">{selectedRoute.origin}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">To</p>
                      <p className="font-medium">{selectedRoute.destination}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Distance</p>
                      <p className="font-medium">{selectedRoute.distance} km</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Duration</p>
                      <p className="font-medium">{formatDuration(selectedRoute.duration)}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Departure Time</p>
                      <p className="font-medium">{selectedRoute.departureTime}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Price</p>
                      <p className="font-medium text-green-600">{formatCurrency(selectedRoute.price)}</p>
                    </div>
                  </div>
                  {selectedRoute.via && (
                    <div className="mt-3">
                      <p className="text-gray-500 text-sm">Stops</p>
                      <p className="font-medium">{selectedRoute.via}</p>
                    </div>
                  )}
                </div>

                <div className="bg-gray-50 p-4 rounded-lg">
                  <h4 className="font-medium text-gray-900 mb-2">Bus Assignment</h4>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-gray-500">Plate Number</p>
                      <p className="font-medium">{selectedRoute.bus?.plateNumber}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Capacity</p>
                      <p className="font-medium">{selectedRoute.bus?.capacity} seats</p>
                    </div>
                  </div>
                </div>

                <div className="bg-gray-50 p-4 rounded-lg">
                  <h4 className="font-medium text-gray-900 mb-2">Performance Metrics</h4>
                  <div className="grid grid-cols-3 gap-4 text-sm">
                    <div>
                      <p className="text-gray-500">Total Bookings</p>
                      <p className="font-semibold text-blue-600">{selectedRoute.bookings || 0}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Total Revenue</p>
                      <p className="font-semibold text-green-600">{formatCurrency(selectedRoute.revenue || 0)}</p>
                    </div>
                    <div>
                      <p className="text-gray-500">Avg. Occupancy</p>
                      <p className={`font-semibold ${getOccupancyColor(selectedRoute.averageOccupancy || 0)}`}>
                        {selectedRoute.averageOccupancy || 0}%
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OperatorRoutes;