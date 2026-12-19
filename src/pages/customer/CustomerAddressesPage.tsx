import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import type { CustomerAddress, CustomerProfile } from '../../types';
import { CustomerLocationPicker } from '../../components/CustomerLocationPicker';

export const CustomerAddressesPage: React.FC = () => {
  const { updateLocalUser } = useAuth();
  const { toast } = useToast();

  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [label, setLabel] = useState('Home');
  const [addressLine, setAddressLine] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [coords, setCoords] = useState<[number, number]>([13.085, 80.2101]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{ customer: CustomerProfile; addresses: CustomerAddress[] }>('/customers/profile')
      .then((res) => {
        if (!active) return;
        setAddresses(res.addresses);
        if (res.customer.latitude && res.customer.longitude) {
          setCoords([Number(res.customer.latitude), Number(res.customer.longitude)]);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!addressLine.trim()) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ addresses: CustomerAddress[] }>('/customers/addresses', {
        method: 'POST',
        body: JSON.stringify({
          label: label.trim() || 'Home',
          address_line: addressLine.trim(),
          latitude: coords[0],
          longitude: coords[1],
          is_default: isDefault,
        }),
      });
      setAddresses(res.addresses);
      setAddressLine('');
      const prof = await apiRequest<{ customer: CustomerProfile }>('/customers/profile');
      updateLocalUser(prof.customer);
      toast('Address saved!', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save address', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: number) {
    try {
      const res = await apiRequest<{ addresses: CustomerAddress[] }>(`/customers/addresses/${id}`, {
        method: 'DELETE',
      });
      setAddresses(res.addresses);
      toast('Address deleted', 'info');
    } catch {
      // ignore
    }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-5 animate-fade-up">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-2xl text-walnut">My Addresses</h2>
      </div>

      <div className="gc-card p-5 space-y-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-mid">
          Saved Addresses ({addresses.length})
        </div>
        {addresses.length === 0 ? (
          <div className="text-xs text-muted py-3">
            No saved addresses yet. Use the map below to add one.
          </div>
        ) : (
          addresses.map((a) => (
            <div
              key={a.id}
              className="flex items-center justify-between gap-3 py-2.5 border-b border-border last:border-none"
            >
              <div className="flex items-center gap-3">
                <span className="text-xl">{a.label === 'Work' ? '💼' : '🏠'}</span>
                <div>
                  <div className="text-sm font-bold text-charcoal">{a.label}</div>
                  <div className="text-xs text-mid">{a.address_line}</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {a.is_default ? (
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-gold-light text-walnut border border-gold-medium">
                    Default
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleDelete(a.id)}
                  className="p-1.5 rounded text-terra hover:bg-terra-light"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleAdd} className="gc-card p-5 space-y-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-mid">
          Add New Address
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase text-mid mb-1">Label</label>
          <select
            className="gc-input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          >
            <option value="Home">🏠 Home</option>
            <option value="Work">💼 Work</option>
            <option value="Other">📍 Other</option>
          </select>
        </div>

        <CustomerLocationPicker
          title="Pin or Detect Address"
          addressLabel="Address Line *"
          addressPlaceholder="Flat / Street / Area / Pincode"
          address={addressLine}
          coords={coords}
          heightClass="h-48"
          onChange={(next) => {
            setAddressLine(next.address);
            setCoords([next.lat, next.lng]);
          }}
        />

        <label className="inline-flex items-center gap-2 text-xs text-charcoal cursor-pointer">
          <input
            type="checkbox"
            checked={isDefault}
            onChange={(e) => setIsDefault(e.target.checked)}
            className="accent-gold"
          />
          Set as default service address
        </label>
        <button type="submit" disabled={saving} className="gc-btn-gold w-full py-3 text-xs">
          {saving ? 'Saving...' : '＋ Save Address'}
        </button>
      </form>
    </div>
  );
};
