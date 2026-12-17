import { useEffect, useState } from 'react'
import { Plus, Search, Filter, Loader2 } from 'lucide-react'
import { Button, Card, CardContent, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/common'
import { useMachineStore } from '@/store/machineStore'
import { useAuthStore } from '@/store/authStore'
import { useSiteFilter } from '@/store/siteStore'
import { machineService } from '@/services/machines'
import { bambuddyService } from '@/services/bambuddy'
import { categoryOrder } from '@/lib/machines'
import { MachineCard } from '@/components/machines/MachineCard'
import { AddMachineDialog } from '@/components/machines/AddMachineDialog'
import api from '@/services/api'
import type { PingStatus } from '@/types'
import type { BamBuddyPrinterStatus } from '@/types/bambuddy'

export function Machines() {
  const { machines: allMachines, setMachines, machineTypes, setMachineTypes, isLoading, setLoading } = useMachineStore()
  const { user } = useAuthStore()
  const { matches: inSite } = useSiteFilter()
  const machines = allMachines.filter((m) => inSite(m.siteId))
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [conditionFilter, setConditionFilter] = useState<string>('all')
  const [typeFilter, setTypeFilter] = useState<string>('all')
  const [showAddDialog, setShowAddDialog] = useState(false)
  const [pingStatus, setPingStatus] = useState<Record<string, PingStatus>>({})
  const [bbStatuses, setBbStatuses] = useState<Record<string, BamBuddyPrinterStatus>>({})

  useEffect(() => {
    const fetchBamBuddy = async () => {
      try {
        const statuses = await bambuddyService.getAllStatuses()
        const map: Record<string, BamBuddyPrinterStatus> = {}
        statuses.forEach((s) => {
          if (s.dashMachineId) map[s.dashMachineId] = s
        })
        setBbStatuses(map)
      } catch {
        // BamBuddy is optional; a failed poll keeps the last known data
      }
    }

    const fetchPing = async () => {
      try {
        const { data: pingResults } = await api.get<PingStatus[]>('/machines/ping/all')
        const statusMap: Record<string, PingStatus> = {}
        pingResults.forEach((result) => {
          statusMap[result.machineId] = result
        })
        setPingStatus(statusMap)
      } catch (pingError) {
        console.error('Failed to ping machines:', pingError)
      }
    }

    const fetchData = async () => {
      setLoading(true)
      try {
        const [machinesData, typesData] = await Promise.all([
          machineService.getAll(),
          machineService.getTypes(),
        ])
        setMachines(machinesData)
        setMachineTypes(typesData)
      } catch (error) {
        console.error('Failed to fetch machines:', error)
      } finally {
        setLoading(false)
      }

      // Fetch ping status and BamBuddy in background after machines are visible
      fetchPing()
      fetchBamBuddy()
    }
    fetchData()

    // Refresh ping status and BamBuddy every 15 seconds
    const refreshInterval = setInterval(async () => {
      try {
        const { data: pingResults } = await api.get<PingStatus[]>('/machines/ping/all')
        const statusMap: Record<string, PingStatus> = {}
        pingResults.forEach((result) => {
          statusMap[result.machineId] = result
        })
        setPingStatus(statusMap)
      } catch (error) {
        console.error('Ping refresh failed:', error)
      }
      fetchBamBuddy()
    }, 15000)

    return () => clearInterval(refreshInterval)
  }, [setMachines, setMachineTypes, setLoading])

  const filteredMachines = machines
    .filter((machine) => {
      const matchesSearch =
        machine.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        machine.location.toLowerCase().includes(searchQuery.toLowerCase()) ||
        machine.model.toLowerCase().includes(searchQuery.toLowerCase())
      const matchesStatus = statusFilter === 'all' || machine.status === statusFilter
      const matchesCondition = conditionFilter === 'all' || machine.condition === conditionFilter
      const matchesType = typeFilter === 'all' || machine.typeId === typeFilter
      return matchesSearch && matchesStatus && matchesCondition && matchesType
    })
    .sort((a, b) => {
      const orderA = categoryOrder[a.type?.name || ''] ?? 99
      const orderB = categoryOrder[b.type?.name || ''] ?? 99
      if (orderA !== orderB) return orderA - orderB
      return a.name.localeCompare(b.name)
    })

  const statusOptions: { value: string; label: string }[] = [
    { value: 'all', label: 'All Status' },
    { value: 'available', label: 'Available' },
    { value: 'in_use', label: 'In Use' },
    { value: 'maintenance', label: 'Maintenance' },
    { value: 'offline', label: 'Offline' },
  ]

  const conditionOptions: { value: string; label: string }[] = [
    { value: 'all', label: 'All Condition' },
    { value: 'functional', label: 'Functional' },
    { value: 'degraded', label: 'Degraded' },
    { value: 'broken', label: 'Broken' },
  ]

  // Cold load: the store is empty until the first fetch resolves
  const showLoading = isLoading && machines.length === 0

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Machines</h1>
          <p className="text-muted-foreground">
            Manage your lab machines and equipment
          </p>
        </div>
        {user?.role === 'admin' && (
          <Button onClick={() => setShowAddDialog(true)}>
            <Plus className="h-4 w-4" />
            Add Machine
          </Button>
        )}
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search machines..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-[150px]">
                <Filter className="h-4 w-4 mr-2" />
                <SelectValue placeholder="Filter by status" />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={conditionFilter} onValueChange={setConditionFilter}>
              <SelectTrigger className="w-full sm:w-[150px]">
                <SelectValue placeholder="Filter by condition" />
              </SelectTrigger>
              <SelectContent>
                {conditionOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="w-full sm:w-[180px]">
                <SelectValue placeholder="Filter by type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                {[...machineTypes]
                  .sort((a, b) => (categoryOrder[a.name] ?? 99) - (categoryOrder[b.name] ?? 99))
                  .map((type) => (
                    <SelectItem key={type.id} value={type.id}>
                      {type.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Machine Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {filteredMachines.map((machine) => (
          <MachineCard key={machine.id} machine={machine} pingStatus={pingStatus[machine.id]} bbStatus={bbStatuses[machine.id]} />
        ))}
      </div>

      {filteredMachines.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            {showLoading ? (
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            ) : (
              <>
                <p className="text-muted-foreground mb-4">
                  {machines.length === 0
                    ? 'No machines added yet'
                    : 'No machines match your filters'}
                </p>
                {user?.role === 'admin' && machines.length === 0 && (
                  <Button onClick={() => setShowAddDialog(true)}>
                    <Plus className="h-4 w-4" />
                    Add your first machine
                  </Button>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}

      <AddMachineDialog
        open={showAddDialog}
        onOpenChange={setShowAddDialog}
        machineTypes={machineTypes}
      />
    </div>
  )
}
