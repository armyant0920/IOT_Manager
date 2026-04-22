using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Web;

namespace Csharp_MVC_WebSite.Models
{
    public static class DataRowExtensions
    {
        public static T MapToModel<T> (DataRow dr) where T : new ()
        {

            if (dr == null) throw new ArgumentNullException(nameof(dr));//4.8以前可能不支援nameof
            
            T obj = new T();
            var prop = typeof (T).GetProperties();
            foreach (var property in prop) {
                if (dr.Table.Columns.Contains(property.Name)) { 
                    var value = dr[property.Name];
                    if (value != DBNull.Value) { 
                        property.SetValue(obj, value, null);
                    }
                
                }
            
            }
            return obj;

        }
    }
}