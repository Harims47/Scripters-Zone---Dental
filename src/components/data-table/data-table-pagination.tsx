import type { Table } from "@tanstack/react-table"
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react"

import { Button } from "../ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select"

interface DataTablePaginationProps<TData> {
  table: Table<TData>
  showSelection?: boolean
  totalRecords?: number
}

function getPageNumbers(currentPage: number, totalPages: number): (number | string)[] {
  if (totalPages <= 1) return [1];
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  if (currentPage <= 4) {
    return [1, 2, 3, 4, 5, '...', totalPages];
  }
  if (currentPage >= totalPages - 3) {
    return [1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
  }
  return [1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages];
}

export function DataTablePagination<TData>({
  table,
  showSelection = false,
  totalRecords,
}: DataTablePaginationProps<TData>) {
  const currentPage = table.getState().pagination.pageIndex + 1;
  const pageCount = table.getPageCount() || 1;
  const pageNumbers = getPageNumbers(currentPage, pageCount);

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between px-2 py-4 gap-4 w-full min-w-0">
      <div className="text-sm text-muted-foreground w-full sm:w-auto text-center sm:text-left">
        {showSelection ? (
          <>
            {table.getFilteredSelectedRowModel().rows.length} of{" "}
            {totalRecords ?? table.getFilteredRowModel().rows.length} row(s) selected.
          </>
        ) : (
          <>Total {totalRecords ?? table.getFilteredRowModel().rows.length} record(s)</>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-6 lg:gap-8 w-full sm:w-auto">
        <div className="flex items-center space-x-2">
          <p className="text-sm font-medium whitespace-nowrap">Rows per page</p>
          {(() => {
            const ALL_PAGE_SIZE = 10000;
            const currentSize = table.getState().pagination.pageSize;
            const selectValue = currentSize >= ALL_PAGE_SIZE ? 'all' : `${currentSize}`;
            return (
              <Select
                value={selectValue}
                onValueChange={(value) => {
                  table.setPageIndex(0);
                  if (value === 'all') {
                    const effectiveAll = Math.max(ALL_PAGE_SIZE, totalRecords ?? table.getFilteredRowModel().rows.length);
                    table.setPageSize(effectiveAll);
                  } else {
                    table.setPageSize(Number(value));
                  }
                }}
              >
                <SelectTrigger className="h-8 min-w-[74px] w-auto px-2.5">
                  <SelectValue>{currentSize >= ALL_PAGE_SIZE ? 'All' : currentSize}</SelectValue>
                </SelectTrigger>
                <SelectContent side="top">
                  {[10, 25, 50, 100].map((pageSize) => (
                    <SelectItem key={pageSize} value={`${pageSize}`}>
                      {pageSize}
                    </SelectItem>
                  ))}
                  <SelectItem value="all">All</SelectItem>
                </SelectContent>
              </Select>
            );
          })()}
        </div>
        <div className="flex w-[100px] items-center justify-center text-sm font-medium">
          Page {currentPage} of {pageCount}
        </div>
        <div className="flex items-center space-x-1.5">
          <Button
            variant="outline"
            className="hidden h-8 w-8 p-0 lg:flex"
            onClick={() => table.setPageIndex(0)}
            disabled={!table.getCanPreviousPage()}
          >
            <span className="sr-only">Go to first page</span>
            <ChevronsLeft className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            className="h-8 w-8 p-0"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
          >
            <span className="sr-only">Go to previous page</span>
            <ChevronLeft className="h-4 w-4" />
          </Button>

          {pageNumbers.map((p, idx) =>
            p === '...' ? (
              <span key={`ellipsis-${idx}`} className="px-1.5 text-xs text-slate-400 select-none">
                ...
              </span>
            ) : (
              <Button
                key={`page-${p}`}
                variant={currentPage === p ? "default" : "outline"}
                className={`h-8 w-8 p-0 text-xs font-semibold ${
                  currentPage === p
                    ? "bg-teal-600 hover:bg-teal-700 text-white border-teal-600"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
                onClick={() => table.setPageIndex((p as number) - 1)}
              >
                {p}
              </Button>
            )
          )}

          <Button
            variant="outline"
            className="h-8 w-8 p-0"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
          >
            <span className="sr-only">Go to next page</span>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            className="hidden h-8 w-8 p-0 lg:flex"
            onClick={() => table.setPageIndex(pageCount - 1)}
            disabled={!table.getCanNextPage()}
          >
            <span className="sr-only">Go to last page</span>
            <ChevronsRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}
