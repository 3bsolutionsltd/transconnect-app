import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { api } from '../../lib/api';

interface RouteStop {
  id: string;
  stopName: string;
  distanceFromOrigin: number;
  priceFromOrigin: number;
  order: number;
  estimatedTime: string;
}

interface StopSelectorProps {
  routeId: string;
  onStopsSelected: (
    boardingStop: string,
    alightingStop: string,
    price: number,
    status: FareCalculationStatus
  ) => void;
}

export type FareCalculationStatus = 'idle' | 'loading' | 'ready' | 'error';

function getErrorMessage(error: unknown, fallback: string) {
  if (axios.isAxiosError<{ error?: string; message?: string }>(error)) {
    return error.response?.data?.error || error.response?.data?.message || fallback;
  }
  return error instanceof Error ? error.message : fallback;
}

const StopSelector: React.FC<StopSelectorProps> = ({ routeId, onStopsSelected }) => {
  const [routeStops, setRouteStops] = useState<RouteStop[]>([]);
  const [selectedBoarding, setSelectedBoarding] = useState<string>('');
  const [selectedAlighting, setSelectedAlighting] = useState<string>('');
  const [calculatedPrice, setCalculatedPrice] = useState<number>(0);
  const [loadingStops, setLoadingStops] = useState<boolean>(true);
  const [loadingPrice, setLoadingPrice] = useState<boolean>(false);
  const [stopsError, setStopsError] = useState<string>('');
  const [priceError, setPriceError] = useState<string>('');

  const boardingStops = routeStops.slice(0, -1);
  const selectedBoardingStop = routeStops.find((stop) => stop.stopName === selectedBoarding);
  const alightingStops = selectedBoardingStop
    ? routeStops.filter((stop) => stop.order > selectedBoardingStop.order)
    : [];

  useEffect(() => {
    let active = true;
    const fetchRouteStops = async () => {
      setLoadingStops(true);
      setStopsError('');
      setRouteStops([]);
      setSelectedBoarding('');
      setSelectedAlighting('');
      setCalculatedPrice(0);
      onStopsSelected('', '', 0, 'idle');
      try {
        const response = await api.get(`/routes/${routeId}/stops`);
        if (!Array.isArray(response.data) || response.data.length < 2) {
          throw new Error('This route has no configured boarding and destination stops.');
        }
        if (active) setRouteStops(response.data);
      } catch (error) {
        if (active) {
          setStopsError(getErrorMessage(error, 'Could not load configured route stops. Please try again.'));
        }
      } finally {
        if (active) setLoadingStops(false);
      }
    };

    if (routeId) {
      fetchRouteStops();
    } else {
      setLoadingStops(false);
      setStopsError('Select a route before choosing journey stops.');
    }

    return () => { active = false; };
  }, [routeId, onStopsSelected]);

  useEffect(() => {
    let active = true;
    const calculatePrice = async () => {
      if (!selectedBoarding || !selectedAlighting) {
        setCalculatedPrice(0);
        setPriceError('');
        setLoadingPrice(false);
        onStopsSelected(selectedBoarding, selectedAlighting, 0, 'idle');
        return;
      }

      setLoadingPrice(true);
      setCalculatedPrice(0);
      setPriceError('');
      onStopsSelected(selectedBoarding, selectedAlighting, 0, 'loading');
      try {
        const response = await api.get(`/routes/${routeId}/stops/calculate-price`, {
          params: {
            boardingStop: selectedBoarding,
            alightingStop: selectedAlighting
          }
        });
        
        const price = Number(response.data.price);
        if (!Number.isFinite(price) || price <= 0) {
          throw new Error('The selected journey does not have a valid configured fare.');
        }
        if (!active) return;
        setCalculatedPrice(price);
        onStopsSelected(selectedBoarding, selectedAlighting, price, 'ready');
      } catch (error) {
        if (active) {
          setPriceError(getErrorMessage(error, 'Could not calculate the configured fare. Please try again.'));
          onStopsSelected(selectedBoarding, selectedAlighting, 0, 'error');
        }
      } finally {
        if (active) setLoadingPrice(false);
      }
    };

    calculatePrice();

    return () => { active = false; };
  }, [routeId, selectedBoarding, selectedAlighting, onStopsSelected]);

  return (
    <div className="space-y-6 bg-white p-6 rounded-lg shadow-md">
      <h3 className="text-lg font-semibold text-gray-900 mb-4">
        Select Your Journey Points
      </h3>

      {/* Boarding Stop Selection */}
      <div>
        <label htmlFor="boarding" className="block text-sm font-medium text-gray-700 mb-2">
          Boarding Point
        </label>
        <select
          id="boarding"
          value={selectedBoarding}
          onChange={(e) => {
            const boarding = e.target.value;
            setSelectedBoarding(boarding);
            setSelectedAlighting('');
            setCalculatedPrice(0);
            setPriceError('');
            onStopsSelected(boarding, '', 0, 'idle');
          }}
          disabled={loadingStops || boardingStops.length === 0}
          className="w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100"
        >
          <option value="">
            {loadingStops ? 'Loading boarding points...' : 'Select boarding point...'}
          </option>
          {boardingStops.map((stop) => (
            <option key={stop.id} value={stop.stopName}>
              {stop.stopName} - {stop.estimatedTime} ({stop.distanceFromOrigin}km)
            </option>
          ))}
        </select>
      </div>

      {/* Alighting Stop Selection */}
      <div>
        <label htmlFor="alighting" className="block text-sm font-medium text-gray-700 mb-2">
          Destination Point
        </label>
        <select
          id="alighting"
          value={selectedAlighting}
          onChange={(e) => {
            const alighting = e.target.value;
            setSelectedAlighting(alighting);
            setCalculatedPrice(0);
            setPriceError('');
            onStopsSelected(
              selectedBoarding,
              alighting,
              0,
              alighting ? 'loading' : 'idle'
            );
          }}
          disabled={!selectedBoarding || loadingStops || loadingPrice}
          className="w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100"
        >
          <option value="">
            {loadingPrice ? 'Calculating fare...' : 'Select destination...'}
          </option>
          {alightingStops.map((stop) => (
            <option key={stop.id} value={stop.stopName}>
              {stop.stopName} - {stop.estimatedTime} ({stop.distanceFromOrigin}km)
            </option>
          ))}
        </select>
      </div>

      {stopsError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {stopsError}
        </p>
      )}

      {priceError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {priceError}
        </p>
      )}

      {/* Journey Summary */}
      {selectedBoarding && selectedAlighting && (
        <div className="bg-blue-50 p-4 rounded-md">
          <h4 className="font-medium text-blue-900 mb-2">Journey Summary</h4>
          <div className="space-y-1 text-sm text-blue-700">
            <p><span className="font-medium">From:</span> {selectedBoarding}</p>
            <p><span className="font-medium">To:</span> {selectedAlighting}</p>
            <p><span className="font-medium">Distance:</span> {
              (() => {
                const boarding = boardingStops.find(s => s.stopName === selectedBoarding);
                const alighting = alightingStops.find(s => s.stopName === selectedAlighting);
                if (boarding && alighting) {
                  return `${alighting.distanceFromOrigin - boarding.distanceFromOrigin}km`;
                }
                return 'Calculating...';
              })()
            }</p>
            <p className="text-lg font-bold text-blue-900">
              <span className="font-medium">Base segment fare:</span>{' '}
              {loadingPrice ? 'Calculating...' : `UGX ${calculatedPrice.toLocaleString()}`}
            </p>
            <p className="text-xs text-blue-700">
              Class fares are scaled from the operator-set full-route fares.
            </p>
          </div>
        </div>
      )}

      {/* Route Map Visualization */}
      {routeStops.length > 0 && (
        <div className="mt-6">
          <h4 className="font-medium text-gray-900 mb-3">Route Map</h4>
          <div className="flex flex-col space-y-2">
            {routeStops.map((stop) => {
              const isBoarding = stop.stopName === selectedBoarding;
              const isAlighting = stop.stopName === selectedAlighting;
              const boardingOrder = selectedBoardingStop?.order;
              const alightingOrder = routeStops.find((item) => item.stopName === selectedAlighting)?.order;
              const isInJourney = selectedBoarding && selectedAlighting && 
                                  boardingOrder !== undefined && alightingOrder !== undefined &&
                                  stop.order >= boardingOrder && stop.order <= alightingOrder;

              return (
                <div
                  key={stop.id}
                  className={`flex items-center p-2 rounded ${
                    isBoarding ? 'bg-green-100 border-l-4 border-green-500' :
                    isAlighting ? 'bg-red-100 border-l-4 border-red-500' :
                    isInJourney ? 'bg-blue-50' : 'bg-gray-50'
                  }`}
                >
                  <div className={`w-3 h-3 rounded-full mr-3 ${
                    isBoarding ? 'bg-green-500' :
                    isAlighting ? 'bg-red-500' :
                    isInJourney ? 'bg-blue-500' : 'bg-gray-300'
                  }`}></div>
                  <div className="flex-1">
                    <span className="font-medium">{stop.stopName}</span>
                    <span className="text-sm text-gray-500 ml-2">
                      {stop.estimatedTime} • {stop.distanceFromOrigin}km • Base fare from origin: UGX {stop.priceFromOrigin.toLocaleString()}
                    </span>
                  </div>
                  {isBoarding && (
                    <span className="text-xs bg-green-500 text-white px-2 py-1 rounded">BOARDING</span>
                  )}
                  {isAlighting && (
                    <span className="text-xs bg-red-500 text-white px-2 py-1 rounded">ALIGHTING</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default StopSelector;