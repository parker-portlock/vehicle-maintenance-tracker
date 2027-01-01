export interface Vehicle {
  id: string;
  make: string;
  model: string;
  type: string;
  year: number;
  vin: string | null;
  purchase_date: string | null;
  trim: string | null;
  paint_code: string | null;
  // Photo presence + timestamp. The image itself is fetched from
  // /api/v1/vehicles/{id}/photo (photo_updated_at busts the cache on replace).
  has_photo: boolean;
  photo_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskDue {
  // Next-due info for one task on a vehicle (GET /vehicles/{id}/next-due)
  task_id: string;
  task_name: string;
  // The vehicle's latest log covering this task (the reference point)
  last_performed_on: string | null;
  last_mileage: number | null;
  interval_miles: number | null;
  interval_months: number | null;
  next_due_date: string | null;
  next_due_mileage: number | null;
  overdue: boolean;
}

export interface VehicleNextDue {
  vehicle_id: string;
  vehicle_name: string;
  // The earliest due item across the vehicle's tasks (see next_due_task)
  next_due_date: string | null;
  next_due_task: string | null;
  next_due_mileage: number | null;
  // Latest logged mileage, stored unit (miles); null when no logs exist
  current_mileage: number | null;
  overdue: boolean;
  // Whole days until next_due_date (negative when overdue); null without a date
  days_until_due: number | null;
  tasks: TaskDue[];
}

export interface MaintenanceTask {
  id: string;
  name: string;
  description: string | null;
  interval_miles: number | null;
  interval_months: number | null;
}

export interface LogPart {
  // id is the referenced inventory part's id
  id: string;
  brand: string;
  name: string;
  category: string;
  quantity: number | null;
}

// Payload shape accepted when writing a log's inventory parts
export interface LogPartRef {
  id: string;
  quantity: number | null;
}

export interface MaintenanceLog {
  id: string;
  vehicle_id: string;
  // All tasks performed in this log (e.g. an oil change and a tire rotation
  // at the same visit), sorted by name.
  tasks: MaintenanceTask[];
  // First task (alphabetical); kept for backwards compatibility.
  task: MaintenanceTask | null;
  mileage: number;
  performed_on: string;
  cost: number | null;
  labor_cost: number | null;
  notes: string | null;
  parts_used: LogPart[] | null;
  created_at: string;
}

export interface Part {
  id: string;
  brand: string;
  name: string;
  category: string;
  part_number: string;
  specification: string | null;
  capacity: number | null;
  // Canonical capacity unit: "L" or "kg" (metric), or null when no unit
  // was chosen. Display units (qt/lbs) are derived from the unit setting.
  capacity_unit: string | null;
  cost: number | null;
  quantity: number;
  supplier: string | null;
  notes: string | null;
}