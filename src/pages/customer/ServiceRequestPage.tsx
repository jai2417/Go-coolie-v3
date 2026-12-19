import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { apiRequest, ApiError } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import type {
  Booking,
  BookingDispatchResult,
  CustomerAddress,
  CustomerProfile,
  ServiceCategory,
  WorkerProfile,
} from '../../types';
import { CustomerLocationPicker } from '../../components/CustomerLocationPicker';

export const ServiceRequestPage: React.FC = () => {
  const [params] = useSearchParams();
  const initialService = params.get('service');
  const initialWorkerId = params.get('workerId');

  const { session } = useAuth();
  const customer = session?.user as CustomerProfile;
  const { toast } = useToast();
  const navigate = useNavigate();

  const [services, setServices] = useState<ServiceCategory[]>([]);
  const [availableWorkers, setAvailableWorkers] = useState<WorkerProfile[]>([]);
  const [loadedDiscoverKey, setLoadedDiscoverKey] = useState<string | null>(null);
  const [selectedWorker, setSelectedWorker] = useState<WorkerProfile | null>(null);
  const [serviceSlug, setServiceSlug] = useState(
    initialService && initialService !== 'all' ? initialService : 'ac'
  );
  const [customService, setCustomService] = useState(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem('gocoolie_draft_request') || '{}');
      return typeof draft.customService === 'string' ? draft.customService : '';
    } catch {
      return '';
    }
  });
  const [problem, setProblem] = useState(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem('gocoolie_draft_request') || '{}');
      return typeof draft.problem === 'string' ? draft.problem : '';
    } catch {
      return '';
    }
  });
  const [notes, setNotes] = useState(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem('gocoolie_draft_request') || '{}');
      return typeof draft.notes === 'string' ? draft.notes : '';
    } catch {
      return '';
    }
  });
  const [scheduledType, setScheduledType] = useState<'NOW' | 'SCHEDULED'>('NOW');
  const [scheduledAt, setScheduledAt] = useState('');
  const [savedAddresses, setSavedAddresses] = useState<CustomerAddress[]>([]);
  const [currentGpsLocation, setCurrentGpsLocation] = useState<{
    address: string;
    lat: number;
    lng: number;
  } | null>(null);
  const [manualDestinationEdited, setManualDestinationEdited] = useState(false);
  const [address, setAddress] = useState(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem('gocoolie_draft_request') || '{}');
      if (typeof draft.address === 'string' && draft.address) return draft.address;
    } catch {
      // ignore
    }
    return customer?.default_address || '';
  });
  const [coords, setCoords] = useState<[number, number]>(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem('gocoolie_draft_request') || '{}');
      if (typeof draft.lat === 'number' && typeof draft.lng === 'number') {
        return [draft.lat, draft.lng];
      }
    } catch {
      // ignore
    }
    return [Number(customer?.latitude || 13.085), Number(customer?.longitude || 80.2101)];
  });
  const [searchingStage, setSearchingStage] = useState<number>(0); // 0 = form, 1..3 = v2 dark searching animation

  useEffect(() => {
    apiRequest<{ services: ServiceCategory[] }>('/services')
      .then((res) => setServices(res.services))
      .catch(() => undefined);

    apiRequest<{ customer: CustomerProfile; addresses: CustomerAddress[] }>('/customers/profile')
      .then((res) => {
        setSavedAddresses(res.addresses || []);
        // Sync default destination only if customer hasn't manually edited/selected a booking destination
        if (!manualDestinationEdited && !sessionStorage.getItem('gocoolie_draft_request')) {
          if (res.customer.default_address && !address) {
            setAddress(res.customer.default_address);
          }
          if (res.customer.latitude != null && res.customer.longitude != null) {
            setCoords([Number(res.customer.latitude), Number(res.customer.longitude)]);
          }
        }
      })
      .catch(() => undefined);

    if (initialWorkerId) {
      apiRequest<{ worker: WorkerProfile }>(`/workers/public/${initialWorkerId}`)
        .then((res) => setSelectedWorker(res.worker))
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialWorkerId]);

  useEffect(() => {
    // Always search around the pinned location — it is exactly what the request is sent with,
    // so this list matches the workers who will actually be notified.
    let active = true;
    const key = `${serviceSlug}|${coords[0]}|${coords[1]}`;
    const qs = new URLSearchParams({
      service: serviceSlug,
      lat: String(coords[0]),
      lng: String(coords[1]),
    });
    apiRequest<{ workers: WorkerProfile[] }>(`/workers/discover?${qs}`)
      .then((res) => {
        if (active) setAvailableWorkers(res.workers);
      })
      .catch(() => {
        if (active) setAvailableWorkers([]);
      })
      .finally(() => {
        if (active) setLoadedDiscoverKey(key);
      });
    return () => {
      active = false;
    };
  }, [serviceSlug, coords]);
  const workersLoaded = loadedDiscoverKey === `${serviceSlug}|${coords[0]}|${coords[1]}`;

  const activeServiceObj = services.find((s) => s.slug === serviceSlug);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const saveDraftAndRedirect = (msg: string) => {
      try {
        sessionStorage.setItem(
          'gocoolie_draft_request',
          JSON.stringify({
            serviceSlug,
            customService,
            problem,
            notes,
            address,
            lat: coords[0],
            lng: coords[1],
          })
        );
      } catch {
        // ignore storage quota errors
      }
      toast(msg, 'warning');
      navigate('/customer/profile?reason=mobile_verification_required');
    };

    if (!customer?.phone || !/^[6-9]\d{9}$/.test(customer.phone) || !customer?.mobile_verified) {
      saveDraftAndRedirect(
        'Please verify your mobile number via OTP in Profile before submitting a booking.'
      );
      return;
    }

    setSearchingStage(1);
    try {
      const bookingPromise = apiRequest<{ booking: Booking; dispatch?: BookingDispatchResult }>('/bookings', {
        method: 'POST',
        body: JSON.stringify({
          service_slug: serviceSlug,
          custom_service: serviceSlug === 'other' ? customService.trim() : undefined,
          problem_description: problem.trim(),
          notes: notes.trim() || undefined,
          scheduled_type: scheduledType,
          scheduled_at: scheduledType === 'SCHEDULED' ? scheduledAt : undefined,
          address_text: address.trim(),
          customer_lat: coords[0],
          customer_lng: coords[1],
          worker_id: selectedWorker?.id || undefined,
        }),
      });

      await new Promise((r) => setTimeout(r, 700));
      setSearchingStage(2);
      const res = await bookingPromise;
      await new Promise((r) => setTimeout(r, 600));
      setSearchingStage(3);
      await new Promise((r) => setTimeout(r, 500));

      sessionStorage.removeItem('gocoolie_draft_request');
      const notified = res.dispatch?.notified_workers ?? 0;
      if (res.dispatch?.mode === 'direct') {
        toast(`Request sent to ${selectedWorker?.full_name || 'your chosen worker'}!`, 'success');
      } else if (notified > 0) {
        toast(`Request sent to ${notified} nearby worker${notified > 1 ? 's' : ''}!`, 'success');
      } else {
        toast(
          'Request is live. No workers are online near you right now — it stays open and workers who come online nearby will see it.',
          'warning'
        );
      }
      navigate(`/customer/bookings/${res.booking.id}`);
    } catch (err) {
      setSearchingStage(0);
      if (
        err instanceof ApiError &&
        (err.code === 'PHONE_REQUIRED' || err.code === 'MOBILE_VERIFICATION_REQUIRED')
      ) {
        try {
          sessionStorage.setItem(
            'gocoolie_draft_request',
            JSON.stringify({ serviceSlug, customService, problem, notes, address })
          );
        } catch {
          // ignore
        }
        toast(err.message, 'warning');
        navigate('/customer/profile?reason=mobile_verification_required');
        return;
      }
      toast(err instanceof Error ? err.message : 'Failed to submit request', 'error');
    }
  }

  // V2 Dark Pulse Searching Screen
  if (searchingStage > 0) {
    return (
      <div className="max-w-xl mx-auto rounded-[24px] gc-dark-wrap text-white p-8 sm:p-12 flex flex-col items-center text-center shadow-modal animate-fade-up">
        <div className="relative w-[170px] h-[170px] mb-7">
          <div className="gc-pulse-ring w-[60px] h-[60px] top-[55px] left-[55px]" />
          <div
            className="gc-pulse-ring w-[90px] h-[90px] top-[40px] left-[40px]"
            style={{ animationDelay: '0.4s' }}
          />
          <div
            className="gc-pulse-ring w-[120px] h-[120px] top-[25px] left-[25px]"
            style={{ animationDelay: '0.8s' }}
          />
          <div
            className="gc-pulse-ring w-[150px] h-[150px] top-[10px] left-[10px]"
            style={{ animationDelay: '1.2s' }}
          />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[58px] h-[58px] bg-gold rounded-[16px] flex items-center justify-center text-2xl shadow-[0_0_0_8px_rgba(200,135,42,0.15),0_12px_36px_rgba(200,135,42,0.45)]">
            {activeServiceObj?.icon || '🔧'}
          </div>
        </div>

        <h2 className="font-display text-2xl mb-1">
          {searchingStage === 1
            ? 'Finding workers...'
            : searchingStage === 2
            ? 'Broadcasting request...'
            : 'Request live!'}
        </h2>
        <p className="text-xs text-white/50 mb-7">
          Scanning nearby professionals around your pinned location
        </p>

        <div className="w-full max-w-xs space-y-2.5 text-left text-xs">
          <div className="flex items-center gap-3 py-2 border-b border-white/10">
            <span>✅</span>
            <span className="text-white/80 flex-1">Location verified</span>
            <span className="text-sage font-bold">Done</span>
          </div>
          <div className="flex items-center gap-3 py-2 border-b border-white/10">
            <span>{searchingStage >= 2 ? '✅' : '🔍'}</span>
            <span className="text-white/80 flex-1">Submitting service request</span>
            <span className="text-gold-medium font-bold">
              {searchingStage >= 2 ? 'Done' : 'Sending...'}
            </span>
          </div>
          <div className="flex items-center gap-3 py-2">
            <span>{searchingStage >= 3 ? '🎉' : '📡'}</span>
            <span className="text-white/80 flex-1">Notifying nearby workers</span>
            <span className="text-sage font-bold">
              {searchingStage >= 3 ? 'Ready!' : 'Waiting'}
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-5 animate-fade-up">
      <div className="gc-card p-6">
        <div className="inline-flex items-center gap-2 bg-gold-light border border-gold-medium rounded-full px-4 py-1.5 mb-4">
          <span className="text-base">{activeServiceObj?.icon || '🔧'}</span>
          <span className="text-xs font-bold text-walnut">
            {activeServiceObj?.name || 'Service Request'}
          </span>
        </div>

        <h2 className="font-display text-2xl text-walnut mb-1">
          {activeServiceObj ? `${activeServiceObj.name} Request` : 'Request Service'}
        </h2>
        <p className="text-xs text-mid mb-5">
          Describe the issue, choose your preferred time, and compare quotes from nearby workers.
        </p>

        {selectedWorker ? (
          <div className="mb-5 p-3.5 rounded-lg bg-gold-light border border-gold-medium flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-walnut">
                Direct Request to: {selectedWorker.full_name}
              </div>
              <div className="text-[11px] text-mid">
                Worker rate: ₹{selectedWorker.hourly_rate}/hr · They will get an instant notification
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedWorker(null)}
              className="text-xs font-bold text-terra underline"
            >
              Broadcast to all
            </button>
          </div>
        ) : availableWorkers.length > 0 && (
          <div className="mb-5 p-3.5 rounded-lg bg-parchment border border-border space-y-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-mid">
              Choose Assignment Mode (Optional)
            </label>
            <select
              className="gc-input text-xs"
              value=""
              onChange={(e) => {
                const wId = Number(e.target.value);
                const found = availableWorkers.find((w) => w.id === wId) || null;
                setSelectedWorker(found);
              }}
            >
              <option value="">📡 Broadcast to all nearby verified workers (Recommended)</option>
              {availableWorkers.map((w) => (
                <option key={w.id} value={w.id}>
                  👨‍🔧 Request {w.full_name} directly (₹{w.hourly_rate}/hr · ★{' '}
                  {Number(w.rating_avg || 0).toFixed(1)})
                </option>
              ))}
            </select>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
              Service Category *
            </label>
            <select
              className="gc-input"
              value={serviceSlug}
              onChange={(e) => setServiceSlug(e.target.value)}
            >
              {services.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.icon} {s.name}
                </option>
              ))}
            </select>
          </div>

          {serviceSlug === 'other' && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                Specify Custom Service *
              </label>
              <input
                required
                className="gc-input"
                placeholder="e.g. Chimney servicing, RO filter change"
                value={customService}
                onChange={(e) => setCustomService(e.target.value)}
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
              Describe your problem *
            </label>
            <textarea
              required
              rows={3}
              className="gc-input"
              placeholder="e.g. AC is not cooling properly, making a loud noise since yesterday..."
              value={problem}
              onChange={(e) => setProblem(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1.5">
              When do you need it? *
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setScheduledType('NOW')}
                className={`p-3.5 rounded-md border-2 text-center transition-all ${
                  scheduledType === 'NOW'
                    ? 'bg-gold border-gold text-white'
                    : 'bg-white border-border text-charcoal'
                }`}
              >
                <div className="text-xl mb-1">⚡</div>
                <div className="text-xs font-bold">Now</div>
                <div className="text-[10px] opacity-75">ASAP</div>
              </button>
              <button
                type="button"
                onClick={() => setScheduledType('SCHEDULED')}
                className={`p-3.5 rounded-md border-2 text-center transition-all ${
                  scheduledType === 'SCHEDULED'
                    ? 'bg-gold border-gold text-white'
                    : 'bg-white border-border text-charcoal'
                }`}
              >
                <div className="text-xl mb-1">📅</div>
                <div className="text-xs font-bold">Schedule</div>
                <div className="text-[10px] opacity-75">Pick time</div>
              </button>
            </div>
          </div>

          {scheduledType === 'SCHEDULED' && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
                Pick Date &amp; Time *
              </label>
              <input
                type="datetime-local"
                required
                className="gc-input"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
              />
            </div>
          )}

          <div className="space-y-2">
            {currentGpsLocation && (
              <div className="p-2.5 rounded-lg bg-white border border-border text-[11px] text-mid flex items-center justify-between gap-2">
                <span className="truncate">
                  <strong className="text-charcoal">Your Current GPS:</strong> {currentGpsLocation.address}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setManualDestinationEdited(true);
                    setAddress(currentGpsLocation.address);
                    setCoords([currentGpsLocation.lat, currentGpsLocation.lng]);
                  }}
                  className="text-gold font-bold shrink-0 hover:underline"
                >
                  Use as Destination
                </button>
              </div>
            )}

            <CustomerLocationPicker
              title="Service Destination (Where worker must visit)"
              addressLabel="Service Destination Address *"
              addressPlaceholder="14, Anna Nagar West, Chennai 600040"
              address={address}
              coords={coords}
              savedAddresses={savedAddresses}
              heightClass="h-48"
              onCurrentGpsDetected={(detected) => setCurrentGpsLocation(detected)}
              onChange={(next) => {
                setManualDestinationEdited(true);
                setAddress(next.address);
                setCoords([next.lat, next.lng]);
              }}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
              Additional Notes
            </label>
            <input
              className="gc-input"
              placeholder="e.g. 2nd floor, AC model Samsung 1.5T, call before arriving..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {!selectedWorker && workersLoaded && (
            <div
              role="status"
              className={`p-2.5 rounded-md border text-xs ${
                availableWorkers.length > 0
                  ? 'bg-sage-light border-sage text-sage-d font-semibold'
                  : 'bg-gold-light border-gold-medium text-walnut'
              }`}
            >
              {availableWorkers.length > 0
                ? `✓ ${availableWorkers.length} verified ${activeServiceObj?.name || ''} worker${
                    availableWorkers.length > 1 ? 's are' : ' is'
                  } online near this pin and will be notified instantly.`
                : `No verified ${activeServiceObj?.name || ''} workers are online near this pin right now. You can still submit — your request stays open and nearby workers will see it as soon as they come online. Make sure the map pin is at your address.`}
            </div>
          )}

          <button
            type="submit"
            className="gc-btn-gold w-full py-3.5 text-sm flex items-center justify-center gap-2"
          >
            <Search className="w-4 h-4" />
            {selectedWorker
              ? `Send Request to ${selectedWorker.full_name}`
              : 'Find Workers Near Me'}
          </button>
        </form>
      </div>
    </div>
  );
};
